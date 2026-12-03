"""Explicit educational Aave operations. Never selects a public-chain signer."""
import re
import hashlib
import json
import os
import threading
import urllib.request
from decimal import Decimal, InvalidOperation
from dapp_registry import normalize, direct_dapps

_provision_slots = threading.BoundedSemaphore(2)


def provision_wallet_background(email, api_key):
    """Link the account at authentication without delaying login on a fork."""
    if not demo_enabled() or not _provision_slots.acquire(blocking=False):
        return
    def provision():
        try:
            provision_wallet(email, api_key)
        except (OSError, ValueError, KeyError):
            pass  # /api/me retries provisioning if the demo service is recovering.
        finally:
            _provision_slots.release()
    threading.Thread(target=provision, daemon=True).start()


def demo_enabled():
    # Enable only after verifying historical reads and a restored position.
    return os.environ.get('ALT_IA_DEMO_ENABLED','0') == '1'


def account_owner(email, api_key):
    return hashlib.sha256((api_key+':demo-owner:'+email.strip().lower()).encode()).hexdigest()


def provision_wallet(email, api_key):
    token=hashlib.sha256((api_key+':alt-ia-browser-v1').encode()).hexdigest()
    request=urllib.request.Request(os.environ.get('ALT_IA_DEMO_URL','http://alt-ia-demo:8840')+'/wallet',
        json.dumps({'owner':account_owner(email,api_key)}).encode(),
        {'Content-Type':'application/json','X-Browser-Token':token})
    with urllib.request.urlopen(request,timeout=2) as response:
        data=json.load(response)
    # Explicit public metadata allowlist: never put keys into an API response.
    return {key:data[key] for key in ('address','chain_id','initial_usdc','gas_eth','protocol','network','simulated')}


def demo_request(text, history=None):
    if not isinstance(text,str) or len(text)>500: return None
    text=normalize(text)
    # A short amount is meaningful only immediately after the demo's own offer.
    previous=next((item.get('content','') for item in reversed(history or []) if item.get('role')=='assistant'),'')
    if re.fullmatch(r'\s*(?:deposite?\s+)?\d+(?:[.,]\d+)?\s*(?:usdc|usd|dolares)?\s*',text) and 'wallet demo' in normalize(previous) and 'aave v3' in normalize(previous):
        value=re.search(r'\d+(?:[.,]\d+)?',text)[0]
        text=f'deposite {value} usdc na aave'
    if re.search(r'["“”`\n]|\b(?:nao|nunca|real|mainnet|v4)\b',text): return None
    if not re.search(r'\baave\b',text): return None
    targets=direct_dapps(text)
    if len(targets)==1 and targets[0]['name'] in ('Aave','Aave V3'):
        return {'action':'open'}
    if not re.match(r'^\s*(?:(?:eu )?(?:quero|pode|vamos|preciso|gostaria de)\s+)?(?:abr\w*|cri\w*|simul\w*|demonstr\w*|deposit\w*|conect\w*|mostr\w*)\b',text): return None
    if not re.search(r'\b(?:demo|demonstracao|teste|fork|posicao|deposit\w*)\b',text): return None
    amount=re.search(r'(?<!\w)(\d+(?:[.,]\d+)?)\s*(eth|usdc|dolares|usd)\b',text)
    if amount and re.search(r'\b(?:deposit\w*|supply|posicao|aplic\w*)\b',text):
        try:
            value=Decimal(amount[1].replace(',','.'))
            asset='ETH' if amount[2]=='eth' else 'USDC'
            if not 0<value<=(Decimal('.09') if asset=='ETH' else 100000) or value.as_tuple().exponent < -6: return {'action':'invalid'}
            return {'action':'supply','amount':format(value,'f'),'asset':asset}
        except InvalidOperation: return {'action':'invalid'}
    if re.search(r'\b(?:usdt|emprest\w*|borrow|sacar|retirar)\b',text): return {'action':'unsupported'}
    return {'action':'open'}

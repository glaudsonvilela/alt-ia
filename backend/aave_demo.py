"""Explicit educational Aave operations. Never selects a public-chain signer."""
import re
import hashlib
import json
import os
import threading
import urllib.request
from decimal import Decimal, InvalidOperation
from dapp_registry import normalize, direct_dapps
from aave_language import numeric_words, request_body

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


ASSETS = {'eth':'ETH', 'weth':'WETH', 'wbtc':'WBTC', 'cbtc':'CBBTC', 'usdc':'USDC', 'usd':'USDC', 'dolar':'USDC', 'dolares':'USDC'}
AMOUNT = r'(?<![\w.,])(\d+(?:[.,]\d+)*)(?:\s*(k|mil))?\s*(?:em\s+|de\s+)?([a-z][a-z0-9._-]{1,19})\b'
OTHER_CONTEXT = r'\b(?:kamino\w*|morpho|uniswap|meteora|orca|simulador|emulador|tail hedge)\b'
AMOUNT_FILLER = {'posicao', 'emprestimo', 'borrow', 'supply', 'lending', 'garantia', 'aave', 'para', 'pra', 'na', 'no', 'vez'}


def window_question(text):
    text=normalize(text)
    return (not re.search(OTHER_CONTEXT+r'|\b(?:pdf|video|noticias?)\b',text)
            and bool(re.search(r'\b(?:minha|meu|aqui|nessa|nesta|essa|esta|tela|janela|painel)\b',text))
            and bool(re.search(r'\b(?:saldo|posic\w*|garantia|colateral|collateral|limite|divida|emprest\w*|borrow|deposit\w*|tela|janela|painel)\b',text)))


def aave_context(history):
    """Only recent conversational context, never a global wallet/browser tab."""
    for item in reversed((history or [])[-10:]):
        value=normalize(str(item.get('content','')))
        if item.get('role')=='user':
            if re.search(OTHER_CONTEXT,value): return False
            if re.search(r'\baave\b',value): return True
        elif re.search(r'\baave v3\b',value) and re.search(r'wallet|carteira|emprestimo|garantia|depositei|abrindo|abri',value):
            return True
    return False


def parse_amount(number, multiplier):
    # Portuguese thousands/decimals; a lone dot followed by three digits is a
    # thousands separator. Reject malformed groups instead of changing the amount.
    if ',' in number:
        if not re.fullmatch(r'(?:\d+|\d{1,3}(?:\.\d{3})+),\d+',number): raise InvalidOperation
        number=number.replace('.','').replace(',','.')
    elif re.fullmatch(r'[1-9]\d{0,2}(?:\.\d{3})+',number): number=number.replace('.','')
    value=Decimal(number)*(1000 if multiplier else 1)
    return value


def demo_request(text, history=None, active_aave=False):
    if not isinstance(text,str) or len(text)>500: return None
    text=normalize(text).strip()
    if re.search(r'["“”`\n]|\b(?:nao|nunca|real|mainnet|v4)\b',text): return None
    # Explicit destinations and requests for the separate calculator win over
    # older Aave context. Questions cannot authorize a transaction.
    if re.search(OTHER_CONTEXT,text) or re.search(r'\b(?:video\w*|pdf\w*|documento\w*|noticia\w*)\b',text): return None
    if not re.search(r'\baave\b',text) and not active_aave and not aave_context(history): return None
    if re.match(r'^(?:como|o que|qual|quanto|por que|se |suponh|explique|expliqu|seria|caso|temos|tenho)',text): return None
    previous=normalize(next((item.get('content','') for item in reversed(history or []) if item.get('role')=='assistant'),''))
    try: short=re.fullmatch(AMOUNT,numeric_words(text))
    except InvalidOperation: short=None
    if short and re.search(r'quanto.*depositar',previous) and 'aave v3' in previous:
        text='deposite '+text
    targets=direct_dapps(text)
    if len(targets)==1 and targets[0]['name'] in ('Aave','Aave V3'): return {'action':'open'}
    text=request_body(text)
    if not re.match(r'^(?:(?:um|uma)\s+)?'
                    r'(?:abr\w*|cri\w*|simul\w*|demonstr\w*|deposit\w*|conect\w*|mostr\w*|'
                    r'colo[qc]\w*|peg\w*|tom\w*|fac\w*|faz\w*|fiz\w*|supply|lending|lend|emprest\w*|borrow|repay|withdraw|apli\w*|troqu\w*|troc\w*|conver\w*|retir\w*|saq\w*|sacar|pagu\w*|quit\w*)\b',text): return None
    if re.search(r'\b(?:troqu\w*|troc\w*|conver\w*|swap)\b',text): return {'action':'exchange_info'}
    withdrawing=bool(re.search(r'\b(?:retir\w*|saq\w*|sacar|withdraw)\b',text))
    repaying=bool(re.search(r'\b(?:pagu\w*|quit\w*|repay)\b',text))
    borrowing=bool(re.search(r'\b(?:borrow|emprestimo|emprestado\w*)\b',text)) and not repaying
    supplying=bool(re.search(r'\b(?:deposit\w*|supply|lend|lending|emprestar|empreste|empresta|apli\w*|posicao|garantia)\b',text))
    if sum((borrowing,supplying,withdrawing,repaying))>1: return {'action':'clarify'}
    if not any((borrowing,supplying,withdrawing,repaying)):
        return {'action':'open'} if re.search(r'\b(?:abr\w*|conect\w*|mostr\w*)\b',text) else {'action':'clarify'}
    try: text=numeric_words(text)
    except InvalidOperation: return {'action':'clarify'}
    matches=list(re.finditer(AMOUNT,text))
    amounts=[match for match in matches if match[3] not in AMOUNT_FILLER]
    # Don't silently ignore an unsupported numeric fragment in a mixed amount.
    remainder=re.sub(AMOUNT,'',text)
    if re.search(r'(?<!\w)\d',remainder): return {'action':'clarify'}
    if len(amounts)!=1: return {'action':'clarify'}
    amount=amounts[0]
    try:
        value=parse_amount(amount[1],amount[2]);asset=ASSETS.get(amount[3],amount[3].upper())
        if not 0<value<=100000 or value.normalize().as_tuple().exponent < -18: return {'action':'invalid'}
        return {'action':'borrow' if borrowing else 'withdraw' if withdrawing else 'repay' if repaying else 'supply',
                'amount':format(value,'f'),'asset':asset}
    except InvalidOperation: return {'action':'invalid'}

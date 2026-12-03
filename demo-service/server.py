"""Isolated Aave V3 forks. The upstream RPC is strictly read-only.

Wallet keys and fork checkpoints are encrypted; neither enters the browser or LLM.
No host ports, Docker socket, or public transaction relay are required.
"""
import base64
import hashlib
import hmac
import json
import os
import secrets
import signal
import socket
import subprocess
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from cryptography.fernet import Fernet
from eth_account import Account
from eth_utils import keccak, to_checksum_address
from fork_source import ForkSource, RpcPool

CHAIN_ID = 31337
POOL = '0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2'
GATEWAY = '0xd01607c3c5ecaba394d8be377a08590149325722'
WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
POOL_PROVIDER = '0x2f39d218133afab8f2b819b1066c7e434ad94e9e'
UI_POOL = '0x2dad8162a989cd99d673de4425bb2298db1e1aa2'
UI_INCENTIVES = '0xe3dff4052f0bf6134acb73beaE8fe2317d71f047'.lower()
WALLET_BALANCES = '0xc7be5307ba715ce89b152f3df0658295b3dba8e2'
TOKEN_FILE = os.environ.get('ALT_IA_DEMO_TOKEN_FILE', '/run/secrets/browser-token')
RPC_URL = os.environ.get('ALT_IA_DEMO_SOURCE_RPC', 'https://mainnet.gateway.tenderly.co')
RPC_CUPS = str(max(50, min(1000, int(os.environ.get('ALT_IA_DEMO_RPC_CUPS', '330')))))
UPSTREAM = RpcPool(RPC_URL)
STATE_DIR = Path(os.environ.get('ALT_IA_DEMO_STATE_DIR', '/data'))
READ_METHODS = {'eth_call','eth_estimateGas','eth_chainId','eth_blockNumber','eth_getBalance',
                'eth_getCode','eth_getStorageAt','eth_getTransactionCount','eth_getTransactionReceipt',
                'eth_getTransactionByHash','eth_getBlockByNumber','eth_getBlockByHash',
                'eth_gasPrice','eth_maxPriorityFeePerGas','eth_feeHistory','net_version',
                'web3_clientVersion','eth_getLogs'}
INITIAL_USDC = 100_000 * 10**6
GAS_ETH = 10**17
wallet_lock = threading.RLock()
market_lock = threading.Lock()


def validate_owner(owner):
    if len(owner)!=64 or any(c not in '0123456789abcdef' for c in owner):
        raise ValueError('Conta de demonstração inválida.')


def cipher_for(token):
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256((token+':aave-demo-v1').encode()).digest()))


def save_encrypted(path, body, cipher):
    STATE_DIR.mkdir(parents=True,exist_ok=True)
    temp=path.with_suffix('.tmp')
    temp.write_bytes(cipher.encrypt(json.dumps(body).encode()))
    temp.chmod(0o600);temp.replace(path)


def wallet_for(owner, token):
    """Provisioning is cheap: no chain/node startup on the login request."""
    validate_owner(owner)
    with wallet_lock:
        path=STATE_DIR/(owner+'.wallet.enc');cipher=cipher_for(token)
        if path.exists(): return Account.from_key(json.loads(cipher.decrypt(path.read_bytes()))['private_key'])
        # Preserve wallets created before login provisioning was introduced.
        legacy=STATE_DIR/(owner+'.enc')
        wallet=Account.from_key(json.loads(cipher.decrypt(legacy.read_bytes()))['private_key']) if legacy.exists() else Account.create()
        save_encrypted(path,{'private_key':wallet.key.hex(),'created':int(time.time())},cipher)
        return wallet


def wallet_metadata(wallet):
    return {'address':wallet.address,'chain_id':CHAIN_ID,'initial_usdc':'100000','gas_eth':'0.1',
            'protocol':'Aave V3','network':'Ethereum · Simulação','simulated':True}


def rpc(url, method, params=(), timeout=120):
    body=json.dumps({'jsonrpc':'2.0','id':1,'method':method,'params':list(params)}).encode()
    with urllib.request.urlopen(urllib.request.Request(url,body,{'Content-Type':'application/json'}),timeout=timeout) as response:
        result=json.load(response)
    if 'error' in result:
        raise ValueError('A rede simulada recusou esta operação.')
    return result['result']


def selector(signature):
    return '0x' + keccak(text=signature)[:4].hex()


def word(data, index):
    value=data[10 + index*64:10 + (index+1)*64]
    if len(value)!=64: raise ValueError('Parâmetros incompletos.')
    return value


def validate_transaction(tx, address):
    if not isinstance(tx,dict) or tx.get('from','').lower()!=address.lower():
        raise ValueError('Use a wallet de demonstração desta sessão.')
    if 'chainId' in tx and int(str(tx['chainId']),16 if str(tx['chainId']).startswith('0x') else 10)!=CHAIN_ID:
        raise ValueError('Operações disponíveis somente na rede simulada.')
    target=str(tx.get('to','')).lower(); data=str(tx.get('data','0x')).lower()
    if len(data)>4096 or not data.startswith('0x'):
        raise ValueError('Operação inválida.')
    int(data[2:] or '0',16)
    allowed={
        GATEWAY:{selector('depositETH(address,address,uint16)')},
        POOL:{selector('supply(address,uint256,address,uint16)'),selector('borrow(address,uint256,uint256,uint16,address)'),
              selector('repay(address,uint256,uint256,address)'),selector('withdraw(address,uint256,address)')},
        WETH:{selector('approve(address,uint256)'),selector('deposit()')},
        USDC:{selector('approve(address,uint256)')},
    }
    if data[:10] not in allowed.get(target,set()):
        raise ValueError('Esta primeira versão aceita apenas operações da Aave V3 com ETH, WETH e USDC.')
    if target==GATEWAY:
        if '0x'+word(data,0)[-40:]!=POOL or '0x'+word(data,1)[-40:]!=address.lower():
            raise ValueError('Destino da posição inválido.')
    elif data[:10]==selector('approve(address,uint256)'):
        if '0x'+word(data,0)[-40:]!=POOL: raise ValueError('Aprovação restrita ao pool da Aave V3.')
    elif target==POOL:
        if '0x'+word(data,0)[-40:] not in {WETH,USDC}: raise ValueError('Ativo ainda não disponível nesta demonstração.')
        recipient_index={selector('supply(address,uint256,address,uint16)'):2,
                         selector('withdraw(address,uint256,address)'):2,
                         selector('borrow(address,uint256,uint256,uint16,address)'):4,
                         selector('repay(address,uint256,uint256,address)'):3}[data[:10]]
        if '0x'+word(data,recipient_index)[-40:]!=address.lower(): raise ValueError('Use a própria wallet demo.')
    value=int(str(tx.get('value','0x0')),16 if str(tx.get('value','0x0')).startswith('0x') else 10)
    if value<0 or value>100*10**18: raise ValueError('Valor fora do saldo de demonstração.')
    return {'to':to_checksum_address(target),'data':data,'value':value}


class Fork:
    def __init__(self,owner,token):
        self.owner=owner; self.lock=threading.RLock(); self.read_checkpoint_lock=threading.Lock(); self.last_used=time.monotonic(); self.process=None
        self.cipher=cipher_for(token)
        self.path=STATE_DIR/(owner+'.enc'); self.transactions=[]
        self.clock_caught_up=True
        stored=json.loads(self.cipher.decrypt(self.path.read_bytes())) if self.path.exists() else None
        self.wallet=wallet_for(owner,token)
        self.block=stored['fork_block'] if stored else int(rpc(RPC_URL,'eth_blockNumber'),16)
        cached=dict(stored.get('upstream_cache',{})) if stored else {}
        # New accounts can share immutable public market reads from a recent
        # block. Wallet keys, funded balances and modified state are never shared.
        market_path=STATE_DIR/'market.rpc.enc'
        if market_path.exists():
            market=json.loads(self.cipher.decrypt(market_path.read_bytes()))
            if (not stored and 0<=self.block-market['fork_block']<=150) or self.block==market['fork_block']:
                self.block=market['fork_block'];cached.update(market['cache'])
        read_path=self.path.with_suffix('.rpc.enc')
        if read_path.exists():
            saved_reads=json.loads(self.cipher.decrypt(read_path.read_bytes()))
            if saved_reads['fork_block']==self.block: cached.update(saved_reads['cache'])
        self.source=ForkSource(self.block,UPSTREAM.request,cached,batch=UPSTREAM.batch)
        source_url=self.source.start()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0)); port=sock.getsockname()[1]
        self.url=f'http://127.0.0.1:{port}'
        self.process=subprocess.Popen(['anvil','--host','127.0.0.1','--port',str(port),'--chain-id',str(CHAIN_ID),
            '--fork-url',source_url,'--fork-block-number',str(self.block),'--accounts','0','--no-storage-caching',
            '--no-fork-node-info','--fork-state-by-number','--silent','--retries','1','--timeout','12000',
            '--compute-units-per-second',RPC_CUPS,'--threads','2',
            '--block-time','12','--mixed-mining','--prune-history','128'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            for _ in range(80):
                if self.process.poll() is not None: raise ValueError('A rede simulada não iniciou.')
                try:
                    if int(rpc(self.url,'eth_chainId',timeout=1),16)==CHAIN_ID: break
                except OSError: time.sleep(.2)
            else: raise ValueError('A rede simulada demorou para iniciar.')
            if stored:
                rpc(self.url,'anvil_loadState',[stored['state']]); self.transactions=stored.get('transactions',[])
                # Restore elapsed time so supply/debt indexes continue to accrue.
                block=rpc(self.url,'eth_getBlockByNumber',['latest',False])
                elapsed=max(0,int(time.time())-int(block['timestamp'],16))
                if elapsed:
                    try: rpc(self.url,'evm_increaseTime',[elapsed]);rpc(self.url,'evm_mine')
                    except (ValueError,OSError):
                        # Mining can require an uncached beacon-history slot. An
                        # unavailable upstream must not prevent reading saved positions.
                        self.clock_caught_up=False
            else:
                rpc(self.url,'anvil_setBalance',[self.wallet.address,hex(GAS_ETH)])
            if not stored or stored.get('funding_version')!=2:
                # Circle FiatTokenV2 balances mapping, verified by balanceOf after
                # mutation. This RPC is internal only and never sent upstream.
                slot='0x'+keccak(bytes.fromhex(self.wallet.address[2:].lower().zfill(64)+format(9,'064x'))).hex()
                previous=rpc(self.url,'eth_getStorageAt',[USDC,slot,'latest'])
                rpc(self.url,'anvil_setStorageAt',[USDC,slot,'0x'+format(INITIAL_USDC,'064x')])
                balance=rpc(self.url,'eth_call',[{'to':USDC,'data':selector('balanceOf(address)')+self.wallet.address[2:].lower().zfill(64)},'latest'])
                if int(balance,16)!=INITIAL_USDC:
                    rpc(self.url,'anvil_setStorageAt',[USDC,slot,previous])
                    raise ValueError('O saldo de teste não pôde ser confirmado.')
            if len(rpc(self.url,'eth_getCode',[POOL,'latest']))<=2: raise ValueError('Contratos da Aave V3 indisponíveis neste fork.')
            self.checkpoint()
        except Exception:
            self.process.terminate(); self.process.wait(timeout=5); self.source.close(); raise

    def checkpoint(self):
        self.checkpoint_reads()
        state=rpc(self.url,'anvil_dumpState',timeout=30)
        raw=json.dumps({'private_key':self.wallet.key.hex(),'fork_block':self.block,'state':state,
                        'funding_version':2,'transactions':self.transactions[-100:],
                        'upstream_cache':self.source.snapshot()}).encode()
        if len(raw)>50_000_000: raise ValueError('O estado da demonstração excedeu o limite.')
        STATE_DIR.mkdir(parents=True,exist_ok=True)
        temp=self.path.with_suffix('.tmp'); temp.write_bytes(self.cipher.encrypt(raw));temp.chmod(0o600);temp.replace(self.path)

    def checkpoint_reads(self):
        # Do not wait for a long eth_call/dumpState to persist hydration progress.
        with self.read_checkpoint_lock:
            saved={'fork_block':self.block,'cache':self.source.snapshot()}
            save_encrypted(self.path.with_suffix('.rpc.enc'),saved,self.cipher)
            with market_lock:
                path=STATE_DIR/'market.rpc.enc'
                prior=json.loads(self.cipher.decrypt(path.read_bytes())) if path.exists() else None
                if not prior or self.block>=prior['fork_block']:
                    if prior and self.block==prior['fork_block']:
                        saved={'fork_block':self.block,'cache':{**prior['cache'],**saved['cache']}}
                    save_encrypted(path,saved,self.cipher)

    def metadata(self):
        return {**wallet_metadata(self.wallet),'fork_block':self.block,
                'transactions':self.transactions[-10:],'clock_caught_up':self.clock_caught_up}

    def request(self,method,params):
        # Reads run concurrently; signing and checkpoint writes stay serialized.
        self.last_used=time.monotonic()
        if method in READ_METHODS:
            if method=='eth_getLogs':
                latest=int(rpc(self.url,'eth_blockNumber'),16)
                params=[{**params[0],'fromBlock':hex(max(self.block,latest-1000)),'toBlock':'latest'}]
            return rpc(self.url,method,params)
        with self.lock:
            self.last_used=time.monotonic()
            if method in {'eth_accounts','eth_requestAccounts'}: return [self.wallet.address]
            if method=='eth_sendTransaction':
                tx=validate_transaction(params[0],self.wallet.address)
                if int(rpc(self.url,'eth_chainId'),16)!=CHAIN_ID: raise ValueError('Rede simulada inválida.')
                gas=int(rpc(self.url,'eth_estimateGas',[{**tx,'from':self.wallet.address,'value':hex(tx['value'])}]),16)
                if gas>3_000_000: raise ValueError('Operação muito complexa para esta demonstração.')
                tx.update(chainId=CHAIN_ID,nonce=int(rpc(self.url,'eth_getTransactionCount',[self.wallet.address,'pending']),16),
                          gas=min(3_000_000,int(gas*1.3)+50000),gasPrice=int(rpc(self.url,'eth_gasPrice'),16))
                signed=self.wallet.sign_transaction(tx)
                txhash=rpc(self.url,'eth_sendRawTransaction',['0x'+signed.raw_transaction.hex()])
                self.transactions.append({'hash':txhash,'time':int(time.time()),'to':tx['to']})
                self.checkpoint()
                return txhash
            if method not in READ_METHODS: raise ValueError('Método não disponível para a wallet de demonstração.')
            if method=='eth_getLogs':
                # Avoid a full-chain history crawl on a shared training service.
                latest=int(rpc(self.url,'eth_blockNumber'),16)
                params=[{**params[0],'fromBlock':hex(max(self.block,latest-1000)),'toBlock':'latest'}]
            return rpc(self.url,method,params)

    def close(self):
        with self.lock:
            try: self.checkpoint()
            finally:
                self.process.terminate();self.process.wait(timeout=8);self.source.close()


forks={}; manager_lock=threading.Lock(); fork_start_lock=threading.Lock()
warm_pool=ThreadPoolExecutor(max_workers=2,thread_name_prefix='demo-warm')
warming=set(); warm_lock=threading.Lock()


def dashboard_calls(address):
    provider=POOL_PROVIDER[2:].zfill(64);user=address[2:].lower().zfill(64)
    return [{'to':target,'data':selector(signature)+arguments} for target,signature,arguments in (
        (UI_POOL,'getReservesData(address)',provider),
        (UI_POOL,'getUserReservesData(address,address)',provider+user),
        (UI_POOL,'getEModes(address)',provider),
        (WALLET_BALANCES,'getUserWalletBalances(address,address)',provider+user),
        (UI_INCENTIVES,'getReservesIncentivesData(address)',provider),
        (UI_INCENTIVES,'getUserReservesIncentivesData(address,address)',provider+user),
    )]


def get_fork(owner,token):
    validate_owner(owner)
    # Opening/restoring one account can take seconds. Never hold the registry
    # lock across that work: existing accounts must keep reading and scrolling.
    with manager_lock:
        if owner in forks:
            forks[owner].last_used=time.monotonic()
            return forks[owner]
    with fork_start_lock:
        with manager_lock:
            if owner in forks:
                forks[owner].last_used=time.monotonic()
                return forks[owner]
            evicted=None
            if len(forks)>=4:
                oldest=min(forks,key=lambda key:forks[key].last_used)
                if time.monotonic()-forks[oldest].last_used<300: raise ValueError('As demonstrações estão ocupadas. Tente em instantes.')
                evicted=forks.pop(oldest)
        if evicted: evicted.close()
        created=Fork(owner,token)
        with manager_lock: forks[owner]=created
        return created


def warm_wallet(owner,token):
    """Prepare reserve state after login, without blocking authentication."""
    with warm_lock:
        if owner in warming or len(warming)>=8 or owner in forks: return
        warming.add(owner)
    def prepare():
        try:
            fork=get_fork(owner,token)
            calls=dashboard_calls(fork.wallet.address)
            fork.source.prefetch_calls(calls)
            # Materialize the actual funded/modified wallet state locally.
            with ThreadPoolExecutor(max_workers=4) as pool:
                list(pool.map(lambda call:fork.request('eth_call',[call,'latest']),calls))
            fork.checkpoint_reads()
        except Exception: pass  # Opening the dApp retries with a visible status.
        finally:
            with warm_lock: warming.discard(owner)
    warm_pool.submit(prepare)


class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def respond(self,status,body):
        raw=json.dumps(body).encode(); self.send_response(status);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(raw)));self.end_headers()
        try: self.wfile.write(raw)
        except (BrokenPipeError,ConnectionResetError): pass
    def do_POST(self):
        token=Path(TOKEN_FILE).read_text().strip()
        if not hmac.compare_digest(self.headers.get('X-Browser-Token',''),token): return self.respond(403,{'error':'Acesso negado.'})
        try:
            length=int(self.headers.get('Content-Length','0'))
            if not 2<=length<=100000: raise ValueError('Requisição inválida.')
            body=json.loads(self.rfile.read(length));owner=str(body.get('owner',''))
            if self.path=='/wallet':
                metadata=wallet_metadata(wallet_for(owner,token))
                warm_wallet(owner,token)
                return self.respond(200,metadata)
            if self.path not in ('/session','/rpc'): raise ValueError('Ação desconhecida.')
            fork=get_fork(owner,token)
            if self.path=='/session': return self.respond(200,fork.metadata())
            if self.path=='/rpc':
                requests=body['request']; batch=isinstance(requests,list)
                if not batch: requests=[requests]
                if len(requests)>30: raise ValueError('Lote muito grande.')
                result=[]
                for request in requests:
                    try: item={'result':fork.request(request['method'],request.get('params',[]))}
                    except (ValueError,TypeError,KeyError): item={'error':{'code':-32000,'message':'Operação indisponível neste ambiente simulado.'}}
                    result.append({'jsonrpc':'2.0','id':request.get('id'),**item})
                return self.respond(200,result if batch else result[0])
            raise ValueError('Ação desconhecida.')
        except Exception as error:
            # Do not log RPC URLs, keys, account details or transaction payloads.
            print(json.dumps({'event':'demo_error','type':type(error).__name__}),flush=True)
            return self.respond(503,{'error':'A demonstração está temporariamente indisponível. O progresso salvo foi preservado.'})


if __name__=='__main__':
    def save_periodically():
        while True:
            time.sleep(60)
            with manager_lock: active=list(forks.values())
            for fork in active:
                try:
                    with fork.lock: fork.checkpoint()
                except Exception: pass
    def save_reads_periodically():
        while True:
            time.sleep(20)
            with manager_lock: active=list(forks.values())
            for fork in active:
                try: fork.checkpoint_reads()
                except Exception: pass
    def shutdown(signum, frame):
        # Save read caches as well as writes, including during a normal deploy.
        with manager_lock:
            for fork in list(forks.values()):
                try: fork.close()
                except Exception: pass
        os._exit(0)
    signal.signal(signal.SIGTERM,shutdown)
    signal.signal(signal.SIGINT,shutdown)
    threading.Thread(target=save_periodically,daemon=True).start()
    threading.Thread(target=save_reads_periodically,daemon=True).start()
    ThreadingHTTPServer(('0.0.0.0',8840),Handler).serve_forever()

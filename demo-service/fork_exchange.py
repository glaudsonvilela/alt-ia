"""Automatic asset preparation using real swaps on the isolated fork only.

No minting, balance overrides, public orders, or public transaction submission.
Deployment/ABI references: developers.uniswap.org/docs/protocols/v3/deployments/
v3-ethereum-deployments and /guides/swapping/multi-hop-swapping.
"""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from eth_abi import encode
from eth_utils import keccak

FACTORY='0x1f98431c8ad98523631ae4a59f267346ea31f984'
QUOTER='0xb27308f9f90d607463bb33ea1bebb41c27ce5ab6'
ROUTER='0xe592427a0aece92de3edee1f18e0157c05861564'
WETH='0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'
PROVIDER='0x2f39d218133afab8f2b819b1066c7e434ad94e9e'
GAS_RESERVE=5*10**15


def data(signature,types=(),values=()):
    return '0x'+keccak(text=signature)[:4].hex()+encode(types,values).hex()


def prepare_balance(fork,asset,amount,rpc):
    """Acquire exactly the missing units, spending existing liquid assets only."""
    assets=fork.assets();entry=assets.get('WETH' if asset=='ETH' else asset)
    if entry is None: return {'converted':False,'reason':'unknown_asset'}
    target,decimals=entry;scaled=Decimal(str(amount))*10**decimals
    if not scaled.is_finite() or scaled<=0 or scaled!=scaled.to_integral_value(): raise ValueError('Valor inválido.')
    units=int(scaled)
    if units>100000*10**decimals: raise ValueError('Valor inválido.')
    wallet=fork.wallet.address
    def read(to,signature,types=(),values=()):
        return rpc(fork.url,'eth_call',[{'to':to,'data':data(signature,types,values)},'latest'])
    def balance(address):return int(read(address,'balanceOf(address)',['address'],[wallet]),16)
    def send(to,calldata,value=0):return fork.send({'to':to,'data':calldata,'value':value})
    def confirmed(tx):
        receipt=rpc(fork.url,'eth_getTransactionReceipt',[tx])
        if not receipt or int(receipt.get('status','0x0'),16)!=1: raise ValueError('Conversão não confirmada.')
    with fork.lock:
        current=int(rpc(fork.url,'eth_getBalance',[wallet,'latest']),16) if asset=='ETH' else balance(target)
        needed=max(0,units+(GAS_RESERVE if asset=='ETH' else 0)-current)
        if not needed:return {'converted':False}
        # Existing WETH may simply be unwrapped; it is never minted for free.
        wrapped=balance(WETH) if asset=='ETH' else 0
        missing=max(0,needed-wrapped)
        conversion=None
        if missing:
            oracle='0x'+read(PROVIDER,'getPriceOracle()')[-40:]
            target_price=int(read(oracle,'getAssetPrice(address)',['address'],[target]),16)
            if target_price<=0:raise ValueError('Preço do ativo indisponível.')
            def pools(left,right):
                def pool(fee):
                    address='0x'+read(FACTORY,'getPool(address,address,uint24)',['address','address','uint24'],[left,right,fee])[-40:]
                    if int(address,16)==0:return (0,fee)
                    return (int(read(address,'liquidity()'),16),fee)
                with ThreadPoolExecutor(max_workers=4) as executor:
                    return [fee for liquidity,fee in sorted(executor.map(pool,(100,500,3000,10000)),reverse=True) if liquidity][:2]
            def best_quote(source):
                # exactOutput paths are encoded from the output back to the input.
                paths=[bytes.fromhex(target[2:])+fee.to_bytes(3,'big')+bytes.fromhex(source[2:]) for fee in pools(source,target)]
                if WETH not in (source,target):
                    for first in pools(source,WETH):
                        for last in pools(WETH,target):
                            paths.append(bytes.fromhex(target[2:])+last.to_bytes(3,'big')+bytes.fromhex(WETH[2:])+first.to_bytes(3,'big')+bytes.fromhex(source[2:]))
                def quote(path):
                    try:return int(read(QUOTER,'quoteExactOutput(bytes,uint256)',['bytes','uint256'],[path,missing]),16),path
                    except (ValueError,OSError):return None
                with ThreadPoolExecutor(max_workers=4) as executor:
                    quotes=[q for q in executor.map(quote,paths) if q and q[0]>0]
                return min(quotes,key=lambda q:q[0]) if quotes else None
            for symbol in sorted(assets,key=lambda s:(s!='USDC',s)):
                source,source_decimals=assets[symbol]
                if source==target:continue
                available=balance(source)
                if not available:continue
                price=int(read(oracle,'getAssetPrice(address)',['address'],[source]),16)
                if not price:continue
                expected=(missing*target_price*10**source_decimals)//(price*10**decimals)
                if available<expected:continue
                quote=best_quote(source)
                if not quote:continue
                required,path=quote
                maximum=min(available,(required*1005+999)//1000)
                # Bounded slippage and price impact, using the same fork's oracle.
                if required>available or required>expected*103//100:continue
                allowance=int(read(source,'allowance(address,address)',['address','address'],[wallet,ROUTER]),16)
                if allowance<maximum:
                    if allowance:confirmed(send(source,data('approve(address,uint256)',['address','uint256'],[ROUTER,0])))
                    confirmed(send(source,data('approve(address,uint256)',['address','uint256'],[ROUTER,maximum])))
                before=balance(source)
                block=rpc(fork.url,'eth_getBlockByNumber',['latest',False])
                payload=data('exactOutput((bytes,address,uint256,uint256,uint256))',
                             ['(bytes,address,uint256,uint256,uint256)'],[(path,wallet,int(block['timestamp'],16)+600,missing,maximum)])
                tx=send(ROUTER,payload);confirmed(tx)
                if balance(target)<(wrapped if asset=='ETH' else current)+missing:raise ValueError('Saldo convertido não confirmado.')
                conversion={'converted':True,'from_asset':symbol,'spent':format(Decimal(before-balance(source))/10**source_decimals,'f'),
                            'asset':asset,'received':format(Decimal(missing)/10**decimals,'f'),'hash':tx}
                break
            if conversion is None:return {'converted':False,'reason':'conversion_unavailable'}
        if asset=='ETH':
            tx=send(WETH,data('withdraw(uint256)',['uint256'],[needed]));confirmed(tx)
            conversion=conversion or {'converted':True,'from_asset':'WETH','asset':'ETH','spent':format(Decimal(needed)/10**18,'f'),'received':format(Decimal(needed)/10**18,'f'),'hash':tx}
        fork.checkpoint()
        return conversion

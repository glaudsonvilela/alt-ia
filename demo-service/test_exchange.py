import threading
import unittest
from unittest.mock import Mock
from eth_abi import decode,encode
from fork_exchange import prepare_balance,data,FACTORY,QUOTER,ROUTER,PROVIDER

USDC='0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
WBTC='0x2260fac5e5542a773aa44fbcfedf7c193bc2c599'


class ExchangeTest(unittest.TestCase):
    def test_existing_budget_is_spent_exactly_and_retries_do_not_buy_twice(self):
        wallet='0x'+'1'*40;oracle='0x'+'2'*40;pool='0x'+'3'*40
        balances={USDC:100000*10**6,WBTC:0};sent=[];read_methods=[]
        fork=Mock(url='http://127.0.0.1:1',lock=threading.RLock(),wallet=Mock(address=wallet))
        fork.assets.return_value={'USDC':(USDC,6),'WBTC':(WBTC,8)}
        def rpc(url,method,params):
            self.assertEqual(url,fork.url);read_methods.append(method)
            if method=='eth_getBlockByNumber':return {'timestamp':'0x1000'}
            if method=='eth_getTransactionReceipt':return {'status':'0x1'}
            self.assertEqual(method,'eth_call');call=params[0];sig=call['data'][:10];target=call['to']
            if sig==data('balanceOf(address)')[:10]:return hex(balances[target])
            if target==PROVIDER:return '0x'+oracle[2:].zfill(64)
            if target==oracle:
                address=decode(['address'],bytes.fromhex(call['data'][10:]))[0]
                return hex((100000 if address==WBTC else 1)*10**8)
            if target==FACTORY:return '0x'+pool[2:].zfill(64)
            if target==pool:return hex(1000000)
            if target==QUOTER:return hex(1000*10**6)
            if sig==data('allowance(address,address)')[:10]:return '0x0'
            self.fail('Unexpected call')
        def send(tx):
            sent.append(tx)
            if tx['to']==ROUTER:
                path,recipient,deadline,received,maximum=decode(['(bytes,address,uint256,uint256,uint256)'],bytes.fromhex(tx['data'][10:]))[0]
                self.assertEqual(recipient,wallet);self.assertEqual(received,10**6)
                self.assertLessEqual(maximum,1005*10**6)
                self.assertEqual(path[:20],bytes.fromhex(WBTC[2:]));self.assertEqual(path[-20:],bytes.fromhex(USDC[2:]))
                balances[USDC]-=1000*10**6;balances[WBTC]+=received
            return '0x'+'a'*64
        fork.send.side_effect=send
        result=prepare_balance(fork,'WBTC','0.01',rpc)
        self.assertTrue(result['converted']);self.assertEqual(result['spent'],'1000')
        self.assertEqual(balances[USDC],99000*10**6);self.assertEqual(balances[WBTC],10**6)
        self.assertEqual(len(sent),2)
        self.assertFalse(prepare_balance(fork,'WBTC','0.01',rpc)['converted'])
        self.assertEqual(len(sent),2)
        self.assertTrue(all(not m.startswith(('anvil_','evm_')) for m in read_methods))

    def test_insufficient_budget_does_not_create_or_spend_funds(self):
        fork=Mock(url='local',lock=threading.RLock(),wallet=Mock(address='0x'+'1'*40))
        fork.assets.return_value={'WBTC':(WBTC,8)}
        def rpc(url,method,params):
            if params[0]['to']==PROVIDER:return '0x'+'2'*64
            if params[0]['to']==WBTC:return '0x0'
            return hex(100000*10**8)
        self.assertEqual(prepare_balance(fork,'WBTC','1',rpc)['reason'],'conversion_unavailable')
        fork.send.assert_not_called();fork.checkpoint.assert_not_called()

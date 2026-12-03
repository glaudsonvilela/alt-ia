import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import server as s
import threading
from concurrent.futures import ThreadPoolExecutor
from fork_source import ForkSource, RpcPool, RpcRateLimited


class DemoSafetyTest(unittest.TestCase):
    def test_cold_wallet_does_not_block_existing_wallet_and_starts_once(self):
        started=threading.Event();release=threading.Event()
        ready=unittest.mock.Mock(last_used=s.time.monotonic())
        created=unittest.mock.Mock(last_used=s.time.monotonic())
        def create(*args):
            started.set();self.assertTrue(release.wait(3));return created
        with patch.object(s,'forks',{'a'*64:ready}),patch.object(s,'Fork',side_effect=create) as factory,ThreadPoolExecutor(3) as pool:
            first=pool.submit(s.get_fork,'b'*64,'test-token')
            self.assertTrue(started.wait(1))
            duplicate=pool.submit(s.get_fork,'b'*64,'test-token')
            try:
                existing=pool.submit(s.get_fork,'a'*64,'test-token')
                self.assertIs(existing.result(timeout=.3),ready)
            finally:release.set()
            self.assertIs(first.result(),created);self.assertIs(duplicate.result(),created)
            factory.assert_called_once()

    def test_failed_start_can_retry_without_losing_existing_wallet(self):
        ready=unittest.mock.Mock(last_used=s.time.monotonic());created=unittest.mock.Mock()
        with patch.object(s,'forks',{'a'*64:ready}),patch.object(s,'Fork',side_effect=[ValueError('offline'),created]):
            with self.assertRaises(ValueError):s.get_fork('b'*64,'test-token')
            self.assertIs(s.get_fork('a'*64,'test-token'),ready)
            self.assertIs(s.get_fork('b'*64,'test-token'),created)

    def test_public_rate_limit_has_bounded_backoff(self):
        pool=RpcPool('https://example.com');result={'result':'0x1'}
        with patch.object(pool,'_request_once',side_effect=[RpcRateLimited(),result]) as request,patch('fork_source.time.sleep') as sleep:
            self.assertEqual(pool._request({'method':'eth_blockNumber'}),result)
            self.assertEqual(request.call_count,2);sleep.assert_called_once_with(.3)
        with patch.object(pool,'_request_once',side_effect=RpcRateLimited()) as request,patch('fork_source.time.sleep'):
            with self.assertRaises(RpcRateLimited):pool._request({})
            self.assertEqual(request.call_count,3)

    def test_prefetch_pins_public_reads_and_reuses_normalized_storage(self):
        address=s.USDC;slot='0x'+'0'*63+'9';seen=[]
        fetch=unittest.mock.Mock(return_value={'accessList':[{'address':address.upper().replace('0X','0x'),'storageKeys':[slot]}]})
        def batch(requests):
            seen.extend(requests)
            return {i:'0x1234' for i,_ in enumerate(requests)}
        source=ForkSource(123,fetch,batch=batch)
        call={'to':s.UI_POOL,'data':'0x1234'}
        source.prefetch_calls([call])
        fetch.assert_called_once_with('eth_createAccessList',[call,'0x7b'])
        self.assertTrue(all(params[-1]=='0x7b' for _,params in seen))
        fetch.side_effect=OSError('offline')
        self.assertEqual(source.request('eth_getStorageAt',[address,'0x09','latest']),'0x1234')
        self.assertEqual(source.request('eth_getCode',[address,'latest']),'0x1234')
        self.assertNotIn('eth_call',{method for method,_ in seen})

    def test_optional_prefetch_failure_keeps_on_demand_reads(self):
        fetch=unittest.mock.Mock(side_effect=[ValueError('unsupported'),'0x1234'])
        source=ForkSource(123,fetch,batch=unittest.mock.Mock())
        source.prefetch_calls([{'to':s.UI_POOL,'data':'0x1234'}])
        self.assertEqual(source.snapshot(),{})
        self.assertEqual(source.request('eth_getCode',[s.USDC,'latest']),'0x1234')

    def test_checkpoint_reuses_pinned_reads_without_upstream(self):
        fetch=unittest.mock.Mock(return_value='0x1234')
        source=ForkSource(123,fetch)
        self.assertEqual(source.request('eth_getStorageAt',[s.USDC,'0x3d','latest']),'0x1234')
        fetch.assert_called_once_with('eth_getStorageAt',[s.USDC,'0x3d','0x7b'])
        restored=ForkSource(123,unittest.mock.Mock(side_effect=OSError('offline')),source.snapshot())
        self.assertEqual(restored.request('eth_getStorageAt',[s.USDC,'0x3d','latest']),'0x1234')
        with self.assertRaises(ValueError):restored.request('eth_sendRawTransaction',['0x1234'])

    def test_failed_reads_are_not_cached(self):
        fetch=unittest.mock.Mock(side_effect=[OSError('offline'),'0x1234'])
        source=ForkSource(123,fetch)
        with self.assertRaises(OSError):source.request('eth_getCode',[s.USDC,'latest'])
        self.assertEqual(source.snapshot(),{})
        self.assertEqual(source.request('eth_getCode',[s.USDC,'latest']),'0x1234')

    def test_adjacent_storage_reads_reuse_exact_block_batch(self):
        batch=unittest.mock.Mock(return_value={i:hex(i+100) for i in range(8)})
        fetch=unittest.mock.Mock(side_effect=OSError('offline'))
        source=ForkSource(123,fetch,batch=batch)
        self.assertEqual(source.request('eth_getStorageAt',[s.USDC,'0x3d','latest']),hex(105))
        self.assertEqual(source.request('eth_getStorageAt',[s.USDC,'0x3e','latest']),hex(106))
        self.assertEqual(batch.call_count,1)
        restored=ForkSource(123,fetch,source.snapshot())
        self.assertEqual(restored.request('eth_getStorageAt',[s.USDC,'0x3e','latest']),hex(106))
        fetch.assert_not_called()

    def test_wallet_per_account_persistent_encrypted(self):
        with tempfile.TemporaryDirectory() as tmp,patch.object(s,'STATE_DIR',Path(tmp)):
            first=s.wallet_for('a'*64,'test-secret');again=s.wallet_for('a'*64,'test-secret')
            other=s.wallet_for('b'*64,'test-secret')
            self.assertEqual(first.address,again.address);self.assertNotEqual(first.address,other.address)
            raw=Path(tmp,'a'*64+'.wallet.enc').read_bytes()
            self.assertNotIn(first.key.hex().encode(),raw)
            self.assertEqual(s.wallet_metadata(first)['initial_usdc'],'100000')

    def test_only_own_recipient_and_fork(self):
        address='0x'+'1'*40
        data=s.selector('supply(address,uint256,address,uint16)')+s.USDC[2:].zfill(64)+format(1000*10**6,'064x')+address[2:].zfill(64)+'0'*64
        good={'from':address,'to':s.POOL,'data':data,'chainId':'0x7a69'}
        s.validate_transaction(good,address)
        for change in ({'chainId':'0x1'},{'from':'0x'+'2'*40},{'to':s.USDC},
                       {'data':data[:138]+('2'*40).zfill(64)+'0'*64}):
            with self.assertRaises(ValueError): s.validate_transaction({**good,**change},address)

    def test_no_arbitrary_signatures_raw_transactions_or_admin_rpc(self):
        fake=s.Fork.__new__(s.Fork);fake.lock=s.threading.RLock()
        for method in ('eth_sendRawTransaction','personal_sign','eth_signTypedData_v4','anvil_setBalance','anvil_impersonateAccount'):
            with self.assertRaises(ValueError): fake.request(method,[])

    def test_borrow_preflight_needs_collateral_and_never_writes(self):
        fake=s.Fork.__new__(s.Fork);fake.wallet=unittest.mock.Mock(address='0x'+'1'*40);fake.url='local-only';fake.lock=threading.RLock();fake.asset_cache=s.ASSETS
        with patch.object(s,'rpc',return_value='0x'+'0'*384) as request:
            result=fake.preflight('borrow','USDC','1000')
        self.assertFalse(result['allowed']);self.assertEqual(result['reason'],'needs_collateral')
        self.assertTrue(all(c.args[1]=='eth_call' for c in request.call_args_list))

    def test_preflight_uses_actual_balance_and_oracle_borrow_limit(self):
        fake=s.Fork.__new__(s.Fork);fake.wallet=unittest.mock.Mock(address='0x'+'1'*40);fake.url='local-only';fake.lock=threading.RLock();fake.asset_cache=s.ASSETS
        with patch.object(s,'rpc',return_value=hex(99000*10**6)),patch.object(fake,'supply_terms',return_value={'can_supply':True,'remaining':None}):
            self.assertFalse(fake.preflight('supply','USDC','100000')['allowed'])
            self.assertTrue(fake.preflight('supply','USDC','1000')['allowed'])
        account='0x'+''.join(format(v,'064x') for v in (5000*10**8,0,4000*10**8,8000,7500,10**30))
        # $4,000 capacity / $100,000 per WBTC = 0.04 WBTC; integer arithmetic.
        with patch.object(s,'rpc',side_effect=[account,'0x'+'2'*64,hex(100000*10**8)]):
            result=fake.preflight('borrow','WBTC','0.05')
        self.assertEqual(result['reason'],'borrow_limit');self.assertEqual(result['available'],'0.04')

    def test_supply_checks_reserve_restrictions_before_preparing_a_missing_balance(self):
        fake=s.Fork.__new__(s.Fork);fake.wallet=unittest.mock.Mock(address='0x'+'1'*40);fake.url='local-only';fake.lock=threading.RLock();fake.asset_cache=s.ASSETS
        for flag in (0,1<<57,1<<60):
            config=0 if flag==0 else (1<<56)|flag
            with patch.object(s,'rpc',return_value='0x'+format(config,'064x')+'0'*(14*64)) as request:
                result=fake.preflight('supply','USDC','1000')
            self.assertEqual(result['reason'],'reserve_unavailable');self.assertFalse(result['allowed'])
            self.assertEqual(request.call_count,1)
        config=(1<<56)|(2000<<116)
        with patch.object(s,'rpc',side_effect=['0x'+format(config,'064x')+'0'*(14*64),hex(1500*10**6)]):
            self.assertEqual(fake.preflight('supply','USDC','1000')['reason'],'supply_cap')

    def test_manual_deposit_resolves_only_real_market_assets(self):
        fake=s.Fork.__new__(s.Fork);fake.url='local-only';fake.lock=threading.RLock();fake.asset_cache={'CBBTC':('0x'+'3'*40,8)}
        with patch.object(fake,'supply_terms',return_value={'can_supply':True,'remaining':None}),patch.object(s,'rpc',side_effect=['0x'+'4'*64,hex(60000*10**8)]):
            result=fake.deposit_info('0x'+'3'*40)
        self.assertEqual(result,{'asset':'CBBTC','decimals':8,'can_supply':True,'price_usd':'60000'})
        with patch.object(s,'rpc') as request:
            with self.assertRaises(ValueError):fake.deposit_info('0x'+'9'*40)
            request.assert_not_called()

    def test_deposited_asset_with_zero_ltv_cannot_be_fixed_by_toggling_collateral(self):
        fake=s.Fork.__new__(s.Fork);fake.wallet=unittest.mock.Mock(address='0x'+'1'*40);fake.url='local-only';fake.lock=threading.RLock();fake.asset_cache=s.ASSETS
        account='0x'+'0'*384
        for ltv,reason in ((0,'collateral_not_eligible'),(7500,'collateral_disabled')):
            reserve='0x'+format(ltv+(7800<<16),'064x')+'0'*(64*14)
            with patch.object(s,'rpc',side_effect=[account,reserve,hex(1000*10**6)]) as request:
                result=fake.preflight('borrow','USDC','1000')
            self.assertEqual(result['reason'],reason);self.assertFalse(result['allowed'])
            self.assertTrue(all(call.args[1]=='eth_call' for call in request.call_args_list))

    def test_market_reserves_are_discovered_and_cached_not_guessed_from_chat(self):
        fake=s.Fork.__new__(s.Fork);fake.url='local-only';fake.lock=threading.RLock()
        usdt='0x'+'3'*40
        def reply(url,method,params):
            self.assertEqual(method,'eth_call')
            data=params[0]['data']
            if data==s.selector('getReservesList()'):return '0x'+format(32,'064x')+format(1,'064x')+usdt[2:].zfill(64)
            if data==s.selector('symbol()'):return '0x'+format(32,'064x')+format(4,'064x')+'USDT'.encode().hex().ljust(64,'0')
            if data==s.selector('decimals()'):return hex(6)
            self.fail('unexpected RPC')
        with patch.object(s,'rpc',side_effect=reply) as request:
            self.assertEqual(fake.assets(),{'USDT':(usdt,6)})
            fake.assets();self.assertEqual(request.call_count,3)
        address='0x'+'1'*40
        data=s.selector('approve(address,uint256)')+s.POOL[2:].zfill(64)+format(1000,'064x')
        good={'from':address,'to':usdt,'data':data,'chainId':'0x7a69'}
        s.validate_transaction(good,address,{usdt})
        with self.assertRaises(ValueError):s.validate_transaction({**good,'to':'0x'+'4'*40},address,{usdt})
        with self.assertRaises(ValueError):s.validate_transaction({**good,'data':data[:10]+('4'*40).zfill(64)+format(1000,'064x')},address,{usdt})

    def test_wbtc_borrow_only_to_own_wallet_and_aave(self):
        address='0x'+'1'*40
        data=s.selector('borrow(address,uint256,uint256,uint16,address)')+s.WBTC[2:].zfill(64)+format(10000,'064x')+format(2,'064x')+'0'*64+address[2:].zfill(64)
        good={'from':address,'to':s.POOL,'data':data,'chainId':'0x7a69'}
        s.validate_transaction(good,address)
        with self.assertRaises(ValueError):s.validate_transaction({**good,'data':data[:-64]+('2'*40).zfill(64)},address)
        with self.assertRaises(ValueError):s.validate_transaction({**good,'chainId':'0x1'},address)

    def test_native_eth_delegation_and_withdrawal_stay_in_own_fork(self):
        address='0x'+'1'*40;tokens={'aToken':'0x'+'2'*40,'debtToken':'0x'+'3'*40}
        data=s.selector('approveDelegation(address,uint256)')+s.GATEWAY[2:].zfill(64)+format(10**16,'064x')
        tx={'from':address,'to':tokens['debtToken'],'data':data,'chainId':'0x7a69'}
        s.validate_transaction(tx,address,{s.WETH},tokens)
        with self.assertRaises(ValueError):s.validate_transaction({**tx,'data':data[:10]+('4'*40).zfill(64)+data[-64:]},address,{s.WETH},tokens)
        data=s.selector('withdrawETH(address,uint256,address)')+s.POOL[2:].zfill(64)+format(10**16,'064x')+address[2:].zfill(64)
        tx={**tx,'to':s.GATEWAY,'data':data}
        s.validate_transaction(tx,address,{s.WETH},tokens)
        with self.assertRaises(ValueError):s.validate_transaction({**tx,'data':data[:-64]+('4'*40).zfill(64)},address,{s.WETH},tokens)


if __name__=='__main__': unittest.main()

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


if __name__=='__main__': unittest.main()

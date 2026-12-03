import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import server as s
from fork_source import ForkSource


class DemoSafetyTest(unittest.TestCase):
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

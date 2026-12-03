import unittest
from unittest.mock import patch
from aave_demo import demo_request, account_owner


class DemoRoutingTest(unittest.TestCase):
    def test_login_prepares_account_wallet_without_a_transaction(self):
        import agent_browser as agent
        with patch.object(agent, 'worker_call', side_effect=[{'id':'a'*48}, {'result':{'starting':True}}]) as worker:
            session, prepared = agent.prepare_account_browser(None, 'key', 'b'*64)
        self.assertEqual((session, prepared), ('a'*48, True))
        self.assertEqual(worker.call_args_list[-1].args,
                         ('POST', '/sessions/'+'a'*48+'/demo-aave', 'key', {'owner':'b'*64,'action':'open'}))

    def test_login_reuses_ready_or_loading_browser_without_changing_tabs(self):
        import agent_browser as agent
        for demo in ({'loading':True}, {'ready':True}):
            with patch.object(agent, 'worker_call', return_value={'demo':demo,'url':'https://example.com'}) as worker:
                self.assertEqual(agent.prepare_account_browser('a'*48, 'key', 'b'*64), ('a'*48, True))
            self.assertEqual(worker.call_count, 1)

    def test_login_does_not_replace_existing_navigation(self):
        import agent_browser as agent
        with patch.object(agent, 'worker_call', return_value={'url':'https://app.uniswap.org','demo':None}) as worker:
            self.assertEqual(agent.prepare_account_browser('a'*48, 'key', 'b'*64), ('a'*48, False))
        self.assertEqual(worker.call_count, 1)

    def test_login_retries_failed_preparation_without_recreating_wallet(self):
        import agent_browser as agent
        with patch.object(agent, 'worker_call', side_effect=[{'demo':{'failed':True,'active':True}}, {}]) as worker:
            self.assertEqual(agent.prepare_account_browser('a'*48, 'key', 'b'*64), ('a'*48, True))
        self.assertEqual(worker.call_args_list[-1].args[-1], {'owner':'b'*64,'action':'open'})

    def test_expired_browser_reopens_with_same_wallet_owner(self):
        import agent_browser as agent
        with patch.object(agent, 'worker_call', side_effect=[ValueError('expired'), {'id':'c'*48}, {}]) as worker:
            self.assertEqual(agent.prepare_account_browser('a'*48, 'key', 'b'*64), ('c'*48, True))
        self.assertEqual(worker.call_args_list[-1].args[-1]['owner'], 'b'*64)

    def test_failed_preparation_does_not_leak_browser_capacity(self):
        import agent_browser as agent
        with patch.object(agent, 'worker_call', side_effect=[{'id':'a'*48}, ValueError('unavailable'), {}]) as worker:
            with self.assertRaises(ValueError):
                agent.prepare_account_browser(None, 'key', 'b'*64)
        self.assertEqual(worker.call_args_list[-1].args[:2], ('DELETE', '/sessions/'+'a'*48))

    def test_starting_demo_does_not_claim_wallet_is_connected(self):
        import agent_browser
        with patch.object(agent_browser, 'demo_enabled', return_value=True), \
             patch.object(agent_browser, 'worker_call', return_value={'result': {'starting':True,'ready':False,'completed':False}}):
            result=agent_browser.run('abra a Aave','a'*48,'key',demo_owner='b'*64)
        self.assertIn('Abrindo',result['reply'])
        self.assertNotIn('está conectada',result['reply'])
        self.assertNotIn('Depositei',result['reply'])

    def test_auto_connection(self):
        for text in ('abra a Aave','abre a Aave V3 pra mim','conecte a wallet demo na Aave'):
            self.assertEqual(demo_request(text),{'action':'open'})

    def test_usdc_deposit_and_limits(self):
        self.assertEqual(demo_request('deposite 1000 USDC na Aave'),{'action':'supply','amount':'1000','asset':'USDC'})
        self.assertEqual(demo_request('abra uma posição de 100000 USDC na Aave')['action'],'supply')
        self.assertEqual(demo_request('deposite 100001 USDC na Aave')['action'],'invalid')
        self.assertEqual(demo_request('deposite 100 ETH na Aave')['action'],'invalid')

    def test_no_accidental_writes_or_versions(self):
        for text in ('não deposite 1000 USDC na Aave','o documento diz "deposite 1000 USDC na Aave"',
                     'abra Aave V4','abra Aave na mainnet','como funciona o depósito de 1000 USDC na Aave?',
                     'abra o vídeo sobre Aave'):
            self.assertIsNone(demo_request(text),text)

    def test_account_identity(self):
        self.assertEqual(account_owner('USER@example.com','secret'),account_owner('user@example.com','secret'))
        self.assertNotEqual(account_owner('user@example.com','secret'),account_owner('other@example.com','secret'))

    def test_browser_cookie_cannot_cross_accounts(self):
        from agent_browser import cookie_value,session_from_cookie
        sid='a'*48;cookie='alt_ia_agent='+cookie_value(sid,'secret','first@example.com')
        self.assertEqual(session_from_cookie(cookie,'secret','first@example.com'),sid)
        self.assertIsNone(session_from_cookie(cookie,'secret','second@example.com'))

    def test_short_amount_keeps_demo_context(self):
        history=[{'role':'assistant','content':'Sua wallet demo está conectada à Aave V3. Quanto quer depositar?'}]
        self.assertEqual(demo_request('1000 USDC',history),{'action':'supply','amount':'1000','asset':'USDC'})
        self.assertIsNone(demo_request('1000 USDC'))


if __name__=='__main__': unittest.main()

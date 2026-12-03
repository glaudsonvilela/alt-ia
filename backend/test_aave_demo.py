import unittest
from aave_demo import demo_request, account_owner


class DemoRoutingTest(unittest.TestCase):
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

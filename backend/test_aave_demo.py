import unittest
from unittest.mock import patch
from aave_demo import demo_request, account_owner


class DemoRoutingTest(unittest.TestCase):
    def test_common_cbbtc_spelling_resolves_to_market_symbol(self):
        self.assertEqual(demo_request('deposite 0,001 cbtc na aave'),{'action':'supply','asset':'CBBTC','amount':'0.001'})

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

    def test_confirmed_operation_with_late_panel_is_not_reported_as_failed(self):
        import agent_browser as agent
        completed={'completed':True,'action':'borrow','amount':'1','asset':'USDT','view_pending':True}
        with patch.object(agent, 'demo_enabled', return_value=True), \
             patch.object(agent, 'active_aave_window', return_value=True), \
             patch.object(agent, 'worker_call', return_value={'result':completed}) as worker:
            result=agent.run('pegue emprestado 1 USDT na Aave','a'*48,'key',demo_owner='b'*64)
        self.assertIn('operação está confirmada',result['reply'])
        self.assertIn('painel ainda está atualizando',result['reply'])
        self.assertNotIn('posição está atualizada',result['reply'])
        self.assertEqual(worker.call_count,1)

    def test_usdc_deposit_and_limits(self):
        self.assertEqual(demo_request('deposite 1000 USDC na Aave'),{'action':'supply','amount':'1000','asset':'USDC'})
        self.assertEqual(demo_request('abra uma posição de 100000 USDC na Aave')['action'],'supply')
        self.assertEqual(demo_request('deposite 100001 USDC na Aave')['action'],'invalid')
        self.assertEqual(demo_request('deposite 100 ETH na Aave'),{'action':'supply','amount':'100','asset':'ETH'})
        self.assertEqual(demo_request('deposite 0.001 WBTC na Aave'),{'action':'supply','amount':'0.001','asset':'WBTC'})
        self.assertEqual(demo_request('deposite 0,001 WBTC na Aave'),{'action':'supply','amount':'0.001','asset':'WBTC'})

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
        self.assertEqual(demo_request('mil dolares',history),{'action':'supply','amount':'1000','asset':'USDC'})
        self.assertIsNone(demo_request('1000 USDC'))

    def test_borrow_screenshot_and_context_use_aave(self):
        history=[{'role':'user','content':'abre a aave'},
                 {'role':'assistant','content':'Sua wallet demo está conectada à Aave V3. Quanto quer depositar?'}]
        for text in ('coloca em borrow 1k em usdc na aave pra mim','pega emprestado 1.000 USDC',
                     'borrow 1k USDC','quero pegar emprestado 1 mil USDC','faça um borrow de 1000 usdc'):
            self.assertEqual(demo_request(text,history),{'action':'borrow','amount':'1000','asset':'USDC'},text)
        self.assertIsNone(demo_request('borrow 1k USDC'))
        self.assertEqual(demo_request('pegue emprestado 0,01 WBTC na Aave'),{'action':'borrow','amount':'0.01','asset':'WBTC'})
        for asset in ('USDT','DAI','GHO','cbBTC'):
            self.assertEqual(demo_request(f'borrow 100 {asset}',history),{'action':'borrow','amount':'100','asset':asset.upper()})
        for command,action in (('retire','withdraw'),('pague','repay'),('repay','repay')):
            self.assertEqual(demo_request(f'{command} 10 USDT na Aave V3 para mim'),{'action':action,'amount':'10','asset':'USDT'})

    def test_real_screenshot_phrases_use_the_same_aave(self):
        history=[{'role':'user','content':'abre a aave'},
                 {'role':'assistant','content':'Abrindo o simulador de lending aqui na Alt-IA.'}]
        for text,action in (
            ('quero que coloque na aave borrow de mil dolares','borrow'),
            ('quero fazer lending de mil dolares','supply'),
            ('emprestar mil dolares','supply'),
            ('gostaria que voce pegasse emprestado mil dólares','borrow'),
            ('poderia fazer um borrow de mil USDC','borrow')):
            self.assertEqual(demo_request(text,history),{'action':action,'amount':'1000','asset':'USDC'},text)

    def test_spoken_amounts_never_execute_a_partial_number(self):
        for phrase,number in (('dois mil e quinhentos','2500'),('quinhentos','500'),
                              ('vinte e cinco','25'),('cem mil','100000'),('2 mil','2000')):
            self.assertEqual(demo_request(f'deposite {phrase} USDT na Aave'),
                             {'action':'supply','amount':number,'asset':'USDT'},phrase)
        for phrase in ('mil e 500','vinte cinco','dois mil mil'):
            self.assertEqual(demo_request(f'deposite {phrase} USDT na Aave')['action'],'clarify',phrase)

    def test_selected_window_is_context_but_never_overrides_current_destination(self):
        self.assertEqual(demo_request('emprestar mil dolares',active_aave=True),
                         {'action':'supply','amount':'1000','asset':'USDC'})
        self.assertIsNone(demo_request('emprestar mil dolares'))
        for text in ('deposite mil USDC na Kamino','abra o simulador de lending',
                     'como funciona lending?','não quero que deposite mil USDC',
                     'abra o vídeo da Aave'):
            self.assertIsNone(demo_request(text,active_aave=True),text)

    def test_active_window_checks_actual_page_not_background_wallet(self):
        import agent_browser as agent
        state={'url':'https://app.aave.com/?marketName=fork_proto_mainnet_v3',
               'demo':{'active':True,'simulated':True}}
        with patch.object(agent,'worker_call',return_value=state):
            self.assertTrue(agent.active_aave_window('a'*48,'key'))
        for change in ({'demo':{'active':False,'simulated':True}},
                       {'url':'https://app.aave.com/?marketName=proto_mainnet_v3'},
                       {'url':'https://kamino.com/home'}):
            with patch.object(agent,'worker_call',return_value={**state,**change}):
                self.assertFalse(agent.active_aave_window('a'*48,'key'))

    def test_context_does_not_override_current_intent_or_change_protocol(self):
        history=[{'role':'user','content':'abra a Aave'}]
        for text in ('abra o simulador de lending','pegue 1k USDC na Kamino',
                     'como pegar 1000 USDC emprestado na Aave?', 'se eu pegar emprestado 1000 USDC',
                     'não coloque em borrow 1000 USDC','o documento diz "borrow 1k USDC"'):
            self.assertIsNone(demo_request(text,history),text)
        history += [{'role':'user','content':'agora abra a Kamino'}]
        self.assertIsNone(demo_request('borrow 1k USDC',history))

    def test_ambiguous_actions_do_not_execute_partial_operations(self):
        for text in ('deposite 1000 USDC e pegue emprestado 500 USDC na Aave',
                     'coloque 1k USDC na Aave','pegue emprestado USDC na Aave'):
            self.assertEqual(demo_request(text),{'action':'clarify'})
        self.assertEqual(demo_request('troque 1000 USDC por WBTC na Aave'),{'action':'exchange_info'})

    def test_borrow_reply_never_claims_supply_or_missing_collateral_success(self):
        import agent_browser as agent
        for result,phrase in (({'blocked':True,'reason':'needs_collateral'},'primeiro é preciso depositar'),
                             ({'completed':True,'action':'borrow','amount':'1000','asset':'USDC'},'Peguei emprestado')):
            with patch.object(agent,'demo_enabled',return_value=True),patch.object(agent,'worker_call',return_value={'result':result}) as worker:
                reply=agent.run('coloca em borrow 1k em usdc na aave pra mim','a'*48,'key',demo_owner='b'*64)
            self.assertIn(phrase,reply['reply'])
            self.assertNotIn('Depositei',reply['reply'])
            self.assertEqual(worker.call_args.args[-1],{'owner':'b'*64,'action':'borrow','amount':'1000','asset':'USDC'})


if __name__=='__main__': unittest.main()

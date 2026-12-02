import unittest
from dapp_registry import direct_dapps, dapp_task, DAPPS


class DappRegistryTests(unittest.TestCase):
    def test_colloquial_opening_and_typos(self):
        for text in ['quero abrir Kaminom', 'abre a kamino pra mim', 'pode abrir a Kamino Finance?',
                     'por favor abra o dapp da Kamino', 'abra Kamnio', 'abbre Kamino', 'quero abrir o Kamino agora']:
            self.assertEqual([item['name'] for item in direct_dapps(text)], ['Kamino'], text)

    def test_multiple_order_dedup_and_versions(self):
        targets = direct_dapps('quero abrir Kaminom, Aave e etc')
        self.assertEqual([item['name'] for item in targets], ['Kamino', 'Aave'])
        self.assertEqual(direct_dapps(dapp_task(targets)), targets)
        self.assertEqual(direct_dapps('abra Aave V3 e Kamino e Kamino')[0], DAPPS['aave v3'])
        self.assertEqual(len(direct_dapps('abra Meteora, Morpho, Orca e Uniswap')), 4)

    def test_other_intents_are_not_swallowed(self):
        for text in ['não abra a Kamino', 'abra o vídeo da Kamino', 'abra o simuladro da Kamino',
                     'abra o simulador da Aave', 'abra o PDF da Kamino', 'o que é Kamino',
                     'como abrir Aave', 'quero abrir uma posição na Aave', 'abra Aave e deposite USDC',
                     'abra Kamino e analise o rendimento', 'abra Kamino ou Aave',
                     'abra Kamino e um protocolo desconhecido', 'abra o documento abre Kamino',
                     'abra "Kamino"', 'quero abrir https://kamino.com', 'abra Aave V2',
                     'abra uma estratégia Kamino', 'abra Aave com minha wallet',
                     'abra Kamino, Aave, Morpho, Uniswap, Meteora', 'abra KAMINO.mp4']:
            self.assertEqual(direct_dapps(text), [], text)


if __name__ == '__main__':
    unittest.main()

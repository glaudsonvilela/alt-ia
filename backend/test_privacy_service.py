"""Run inside alt-ia-privacy, with the actual Portuguese model."""
import unittest
from privacy_service import redact

class TextPrivacyTests(unittest.TestCase):
    def test_financial_quiz_is_preserved(self):
        examples = [
            'C) Trocar BTC por stablecoins automaticamente toda semana.',
            'D) Aumentar a exposição ao BTC usando empréstimos.',
            'Pergunta 3 — Trava de Alta com Put (Bull Put Spread)',
            'B) Vende uma put de strike mais alto e compra uma put de strike mais baixo como proteção, recebendo crédito líquido.',
            'C) Compra BTC à vista e vende um futuro com vencimento em 30 dias.',
            'Tail Hedge, Covered Strangle, Fear & Greed, Renda e Acumulação.',
            'Posso explicar Aave, Kamino, Morpho e Uniswap.',
        ]
        for example in examples:
            with self.subTest(example=example): self.assertEqual(redact(example),example)

    def test_clear_person_names_are_still_hidden(self):
        for example,name in [('João da Silva apresentou a estratégia.','João da Silva'),
                             ('Maria Souza explicou o processo.','Maria Souza'),
                             ('O consultor Pedro Santos explicou.','Pedro Santos'),
                             ('Guilherme explicou o processo.','Guilherme')]:
            with self.subTest(name=name): self.assertNotIn(name,redact(example))

    def test_explicit_contact_stays_private(self):
        self.assertNotIn('pessoa@example.com',redact('Contato: pessoa@example.com.'))
        self.assertNotIn('123.456.789-09',redact('CPF: 123.456.789-09.'))

if __name__=='__main__': unittest.main()

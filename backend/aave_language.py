"""Small deterministic Portuguese amount grammar for explicit fork commands."""
import re
from decimal import InvalidOperation

SMALL = {'zero':0, 'um':1, 'uma':1, 'dois':2, 'duas':2, 'tres':3,
         'quatro':4, 'cinco':5, 'seis':6, 'sete':7, 'oito':8, 'nove':9,
         'dez':10, 'onze':11, 'doze':12, 'treze':13, 'quatorze':14, 'catorze':14,
         'quinze':15, 'dezesseis':16, 'dezessete':17, 'dezoito':18, 'dezenove':19}
TENS = {'vinte':20, 'trinta':30, 'quarenta':40, 'cinquenta':50, 'sessenta':60,
        'setenta':70, 'oitenta':80, 'noventa':90}
HUNDREDS = {'cento':100, 'duzentos':200, 'trezentos':300, 'quatrocentos':400,
            'quinhentos':500, 'seiscentos':600, 'setecentos':700,
            'oitocentos':800, 'novecentos':900}
WORD = '(?:' + '|'.join(sorted({*SMALL, *TENS, *HUNDREDS, 'cem', 'mil'}, key=len, reverse=True)) + ')'
WORDS = re.compile(r'\b' + WORD + r'(?:\s+(?:e\s+)?' + WORD + r')*\b')


def under_thousand(text):
    if text in SMALL: return SMALL[text]
    if text in TENS: return TENS[text]
    if text == 'cem': return 100
    if text in HUNDREDS and text != 'cento': return HUNDREDS[text]
    first, sep, rest = text.partition(' e ')
    if sep and first in TENS and rest in SMALL and 0 < SMALL[rest] < 10:
        return TENS[first] + SMALL[rest]
    if sep and first in HUNDREDS:
        value = under_thousand(rest)
        if 0 < value < 100: return HUNDREDS[first] + value
    raise InvalidOperation


def spoken_number(text):
    if 'mil' not in text.split(): return under_thousand(text)
    parts = re.split(r'\bmil\b', text)
    if len(parts) != 2: raise InvalidOperation
    prefix, suffix = (part.strip() for part in parts)
    thousands = under_thousand(prefix) if prefix else 1
    if thousands < 1: raise InvalidOperation
    suffix = suffix.removeprefix('e ')
    return thousands * 1000 + (under_thousand(suffix) if suffix else 0)


def numeric_words(text):
    def replace(match):
        # "2 mil" already has an explicit numeric multiplier; don't turn it
        # into two separate numbers. Longer mixtures remain ambiguous.
        if match.group() == 'mil' and re.search(r'\d\s*$', text[:match.start()]):
            return 'mil'
        return str(spoken_number(match.group()))
    return WORDS.sub(replace, text)


def request_body(text):
    text = re.sub(r'^(?:(?:por favor|agora|eu)[, ]+)*', '', text)
    text = re.sub(r'^(?:(?:quero|queria|preciso|gostaria)(?:\s+de)?|pode|poderia|consegue|vamos)\s+', '', text)
    text = re.sub(r'^(?:que\s+)?(?:(?:voce|vc|o agente)\s+)?(?:me\s+)?', '', text)
    return text

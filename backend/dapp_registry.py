"""Verified dApp destinations and a narrow shortcut for explicit open requests.

Destinations checked against the projects' official sites on 2026-12-02.
Unknown/complex requests stay with the conversational planner; never guess URLs.
"""
import re
import unicodedata
from urllib.parse import urlsplit


DAPPS = {
    'kamino': {'name': 'Kamino', 'url': 'https://kamino.com/home', 'source': 'https://kamino.com/'},
    'aave': {'name': 'Aave', 'url': 'https://pro.aave.com/', 'source': 'https://aave.com/'},
    'aave v3': {'name': 'Aave V3', 'url': 'https://app.aave.com/', 'source': 'https://pro.aave.com/'},
    'morpho': {'name': 'Morpho', 'url': 'https://app.morpho.org/variable', 'source': 'https://morpho.org/'},
    'uniswap': {'name': 'Uniswap', 'url': 'https://app.uniswap.org/', 'source': 'https://uniswap.org/'},
    'orca': {'name': 'Orca', 'url': 'https://www.orca.so/pools', 'source': 'https://www.orca.so/'},
    'meteora': {'name': 'Meteora', 'url': 'https://app.meteora.ag/', 'source': 'https://app.meteora.ag/'},
}
ALIASES = {'kamino finance': 'kamino', 'kaminom': 'kamino', 'aave pro': 'aave',
           'aave v4': 'aave', 'aave v 3': 'aave v3', 'uni swap': 'uniswap'}
OPEN = re.compile(r'^(?:por favor\s+)?(?:eu\s+)?(?:(?:quero|queria|gostaria de|preciso|pode|poderia)\s+)?'
                  r'(?:ab+ra|ab+re|abrir|abri|acesse|acessar)\b\s*')
FILLER = set('o a os as um uma de da do das dos no na nos nas e ou app apps dapp dapps '
             'aplicativo aplicativos protocolo protocolos site sites oficial oficiais '
             'finance para pra mim me por favor agora tambem etc'.split())


def normalize(text):
    return ''.join(c for c in unicodedata.normalize('NFKD', text.casefold()) if not unicodedata.combining(c))


def one_typo(left, right):
    if abs(len(left) - len(right)) > 1:
        return False
    if len(left) == len(right):
        differences = [i for i, (a, b) in enumerate(zip(left, right)) if a != b]
        return len(differences) == 1 or (len(differences) == 2 and differences[1] == differences[0] + 1
            and left[differences[0]] == right[differences[1]] and left[differences[1]] == right[differences[0]])
    shorter, longer = sorted((left, right), key=len)
    return any(longer[:i] + longer[i + 1:] == shorter for i in range(len(longer)))


def direct_dapps(text):
    """Only complete, simple opening instructions; don't swallow other intent."""
    if not isinstance(text, str) or len(text) > 350:
        return []
    # Preserve explicit URLs, quoted commands and special syntax for the planner.
    if re.search(r'["\'“”‘’`<>/:@\n]|\w\.\w', text):
        return []
    normalized = normalize(text).strip()
    match = OPEN.match(normalized)
    if not match:
        return []
    remaining = normalized[match.end():]
    words = re.findall(r'\w+', remaining)
    # "ou" asks for a choice, rather than authorizing both destinations.
    if 'ou' in words:
        return []
    names = {**{key: key for key in DAPPS}, **ALIASES}
    targets = []
    i = 0
    while i < len(words):
        key, size = None, 0
        for count in (3, 2, 1):
            candidate = ' '.join(words[i:i + count])
            if candidate in names:
                key, size = names[candidate], min(count, len(words) - i)
                break
        if key is None and words[i] not in FILLER and len(words[i]) >= 5:
            matches = [name for name in DAPPS if ' ' not in name and len(name) >= 5 and one_typo(words[i], name)]
            if len(matches) == 1:
                key, size = matches[0], 1
        if key:
            target = DAPPS[key]
            if target not in targets:
                targets.append(target)
            i += size
        elif words[i] in FILLER:
            i += 1
        else:
            return []
    return targets if 1 <= len(targets) <= 4 else []


def dapp_task(targets):
    return 'Abra os dApps ' + ' e '.join(item['name'] for item in targets) + '.'


def reached_dapp(target, state):
    """A failed load or unexpected redirect is never reported as a successful open."""
    try:
        expected, actual = urlsplit(target['url']), urlsplit(state.get('url', ''))
        return (state.get('status') in ('Pronto para navegar', 'Página aberta.')
                and actual.scheme == 'https' and actual.hostname == expected.hostname
                and (expected.path in ('', '/') or actual.path.rstrip('/') == expected.path.rstrip('/')))
    except (TypeError, ValueError):
        return False


DAPP_ROUTING = ('\nPara abrir protocolos DeFi, use o dApp oficial, com correção de erros de escrita '
                '(Kaminom = Kamino). Destinos verificados: '
                + '; '.join(item['name'] + ' = ' + item['url'] for item in DAPPS.values())
                + '. Preserve versões pedidas (Aave V3 é distinta de Aave Pro). Se pedir vários, '
                'nomeie todos em question. Para destinos fora desta lista, confirme o endereço em '
                'fontes oficiais. A lista é referência de destino, não autorização: só navegue quando '
                'o pedido atual solicitar abrir. PDFs, vídeos, pesquisas e simuladores mantêm seus fluxos.\n')

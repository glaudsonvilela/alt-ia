"""Private, memory-only text anonymization. No request/body logging."""
import json, re, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import spacy

NLP = spacy.load("pt_core_news_sm", disable=["parser", "lemmatizer", "attribute_ruler"])
LOCK = threading.Lock()
PUBLIC_TERMS = {'posso','podemos','olá','oi','claro','sim','não','tail hedge','aave','kamino','morpho','uniswap','meteora','orca','fluid','jupiter','solana','ethereum','bitcoin','altside','alt-ia','deribit','covered strangle','delta neutro','lendborrowlab','btcborrowlab','opções lab','poollab','duallab','dólarlab','hyperlend','hyperliquid','curve','pendle','compound','arbitrum','base','bnb','usdc','usdt','weth','wbtc','btc','eth','sol'}
# Financial vocabulary must not become a person just because it starts a heading.
FINANCIAL_WORDS = {'bull','bear','put','call','spread','hedge','tail','strangle','renda',
    'acumulação','acumulacao','trava','alta','baixa','dca','fear','greed','btc','bitcoin',
    'stablecoin','stablecoins','compra','comprar','vende','vender','trocar','aumentar',
    'reduzir','proteger','carteira','portfólio','portfolio','opções','opcoes','crédito',
    'credito','liquidez','staking','lending','borrow','delta','neutro'}
PERSON_CONTEXT = re.compile(r'(?:consultor|consultora|colaborador|colaboradora|autor|autora|cliente|sr\.|sra\.|dr\.|dra\.)\s*$',re.I)
PERSON_ACTION = re.compile(r'^\s+(?:explicou|disse|afirmou|comentou|apresentou|escreveu|respondeu)\b',re.I)

def person_span(entity, text):
    if entity.label_ != 'PER' or entity.text.casefold() in PUBLIC_TERMS:
        return False
    words = [token for token in entity if not token.is_punct]
    if any(t.text.casefold() in FINANCIAL_WORDS for t in words):
        return False
    # POS removes false entities such as "Trocar BTC" and "Vende uma put".
    if any(t.pos_ not in {'PROPN','ADP','DET'} for t in words):
        return False
    proper = [t for t in words if t.pos_ == 'PROPN' and not t.text.isupper()]
    if len(proper) >= 2:
        return True
    # A lone capitalized heading is not enough evidence of a person's name.
    return bool(proper and (PERSON_CONTEXT.search(text[max(0,entity.start_char-60):entity.start_char])
                or PERSON_ACTION.search(text[entity.end_char:entity.end_char+50])))

PATTERNS = [
    re.compile(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}"),
    re.compile(r"(?<!\d)\d{3}\.\d{3}\.\d{3}-\d{2}(?!\d)"),
    re.compile(r"(?<!\d)(?:\+55[ -]?)?\(?[1-9]\d\)?[ -]?9?\d{4}[- ]\d{4}(?!\d)"),
    re.compile(r"(?i)\b(?:senha|password|api[_ -]?key|secret|token de acesso)\s*[:=]\s*[^\s,;]+"),
]

def redact(text):
    spans = [(m.start(),m.end()) for pattern in PATTERNS for m in pattern.finditer(text)]
    with LOCK:
        spans.extend((e.start_char,e.end_char) for e in NLP(text).ents if person_span(e, text))
    merged=[]
    for start,end in sorted(spans):
        if merged and start <= merged[-1][1]: merged[-1]=(merged[-1][0],max(end,merged[-1][1]))
        else: merged.append((start,end))
    for start,end in reversed(merged): text=text[:start]+"[dado pessoal ocultado]"+text[end:]
    return text

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        self.send_response(200 if self.path == '/health' else 404);self.end_headers()
    def do_POST(self):
        try:
            size=int(self.headers.get('Content-Length','0'))
            if self.path != '/redact' or not 0<size<=1000000: raise ValueError()
            texts=json.loads(self.rfile.read(size))
            if not isinstance(texts,list) or len(texts)>300 or any(not isinstance(t,str) or len(t)>200000 for t in texts): raise ValueError()
            body=json.dumps([redact(t) for t in texts],ensure_ascii=False).encode()
            self.send_response(200);self.send_header('Content-Type','application/json');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
        except Exception:
            self.send_response(503);self.end_headers()

if __name__ == '__main__': ThreadingHTTPServer(('0.0.0.0',8830),Handler).serve_forever()

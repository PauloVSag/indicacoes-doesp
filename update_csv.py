import csv, re, time, requests
from bs4 import BeautifulSoup
from datetime import date, timedelta

API = "https://do-api-web-search.doe.sp.gov.br/v2"
JOURNAL_ID = "0953858b-7195-4020-ec15-08db6b8e0e4c"   # Legislativo
SECTION_ID = "51a4f59d-2d0c-40dc-8e54-08db6b96895a"
PREFIXO = "legislativo/expediente/indicacoes-"

def listar_slugs(de, ate, pausa=0.5):
    slugs, pagina, primeiro = {}, 1, True
    while True:
        params = {
            "periodStartingDate": "personalized",
            "PageNumber": pagina,
            "Terms[0]": "indicações",
            "FromDate": de,
            "ToDate": ate,
            "JournalId": JOURNAL_ID,
            "SectionId": SECTION_ID,
            "PageSize": 20,
            "SortField": "Date",
        }
        r = requests.get(f"{API}/advanced-search/publications", params=params, timeout=30)
        r.raise_for_status()
        data = r.json()
        if primeiro and data["items"]:
            print("Chaves de um item:", list(data["items"][0].keys()))
            primeiro = False
        for item in data["items"]:
            slug = item.get("slug", "")
            if slug.startswith(PREFIXO):
                slugs[slug] = item.get("date")
        print(f"página {pagina}/{data['totalPages']} - {len(slugs)} slugs")
        if not data["hasNextPage"]:
            return slugs
        pagina += 1
        time.sleep(pausa)

def baixar(slug):
    r = requests.get(f"{API}/publications/{slug}", timeout=30)
    r.raise_for_status()
    return r.json()

RE_ID = re.compile(r"[?&]id=(\d+)", re.I)
RE_VALOR = re.compile(r"R\$\s*([\d.]+,\d{2})")
RE_MUN = re.compile(
    r"munic[ií]pios?\s+de\s+([^,.;()/]+?)(?=(?:\s*[-–—/]\s*SP\b)?\s*(?:[)\].,;]|$))", re.I)
RE_MUN_SEM_DE = re.compile(
    r"\bmunic[ií]pio\s+(?!de\b)((?:(?!\bde\b)[^.,;()])+?)\s*(?=$|[.,;])", re.I)
RE_MUNICIPAL_DE = re.compile(
    r"\bMunicipal\s+de\s+([A-ZÀ-Ú][^,.;()/]*?)(?=\s*(?:[-–/]\s*SP\b)?\s*(?:[,.;(]|$))")
RE_DE = re.compile(r"\bde\s+((?:(?!\bde\b)[^.,;])+?)\s*(?=$|[.,;])")
CONECTORES = {"de", "da", "do", "das", "dos", "e"}
NAO_MUNICIPIO = {"moradores", "apoio", "custeio", "recursos", "solicitado"}
RE_PREAMBULO = re.compile(r"^Indica ao Poder Executivo do Estado de São Paulo\s*", re.I)
RE_RECURSOS = re.compile(r"^.*?\brecursos(?:\s+(?:financeiros|or[çc]ament[aá]rios))?\s*", re.I)
RE_VALOR_TXT = re.compile(r",?\s*(?:no\s+)?valor\s+de\s+R\$\s*[\d.]+,\d{2}\s*(?:\([^)]*\))?\s*,?", re.I)
RE_ORCAMENTO = re.compile(r",?\s*no\s+or[çc]amento\s+de\s+\d{4}\s*,?", re.I)
RE_LOCAL_FINAL = re.compile(r"[,\s]*(?:no|do|ao|em)\s+munic[ií]pios?\s+de\s+[^.;]*\.?\s*$", re.I)
RE_BENEF = re.compile(r"[,\s]+(?:para|pela)\s+(?:a\s+)?Prefeitura\b.*$", re.I)
RE_UF_FINAL = re.compile(r"\s*[-–/]?\s*\bSP\b\.?\s*$")
RE_ABERTURA = re.compile(r"^[\s,]*(?:(?:para|de)\s+)?(?:(?:a|à|o|as|os)\s+)?", re.I)
RE_PEDE_RECURSOS = re.compile(r"\brecursos\b", re.I)

# Ajuste livre: o texto das indicações NÃO cita a secretaria; isto é inferência por tema.
REGRAS_SECRETARIA = [
    (r"bombeiro|pol[ií]cia|\bbpm\b|\bbaep\b|viatura|guarda civil|seguran[çc]a|colete", "Segurança Pública"),
    (r"sa[úu]de|hospital|santa casa|maternidade|ambul[âa]ncia|m[ée]dic|cir[úu]rgic|fitoter", "Saúde"),
    (r"escola|etec|educa[çc][ãa]o|universidade|creche|\bapae\b", "Educação"),
    (r"cultur|teatro|museu|festival|art[ií]stic", "Cultura"),
    (r"espor|futebol|futsal|campeonato|quadra|karat", "Esportes"),
    (r"assist[êe]ncia|vulnerabilidade|situa[çc][ãa]o de rua|crian[çc]a|idoso|v[ií]nculos", "Desenvolvimento Social"),
    (r"agricultur|trator|agroecolog|assentamento|pipa|rural", "Agricultura e Abastecimento"),
    (r"qualifica[çc][ãa]o profissional|empreendedorismo|emprego", "Desenvolvimento Econômico"),
    (r"pavimenta|recapeamento|asf[áa]lt|infraestrutura|obras", "Infraestrutura"),
]

def extrair_id_alesp(link):
    m = RE_ID.search(link or "")
    return int(m.group(1)) if m else None

def extrair_valor(txt):
    m = RE_VALOR.search(txt)
    return float(m.group(1).replace(".", "").replace(",", ".")) if m else None

def eh_nome_proprio(nome):
    palavras = nome.split()
    return bool(palavras) and all(p[0].isupper() or p.lower() in CONECTORES for p in palavras)

def extrair_municipio(txt):
    achados = RE_MUN.findall(txt)
    if achados:
        return achados[-1].strip()
    m = re.search(r"(.+?)\s*[-–/]?\s*\bSP\b\.?\s*$", txt)
    if m:
        cauda = re.split(r",\s*|\s+(?:de|em)\s+|\s+[-–]\s+", m.group(1))[-1]
        cauda = re.sub(r"^(?:em|de)\s+", "", cauda.strip(" ."))
        if cauda:
            return cauda

    for cand in reversed(RE_MUN_SEM_DE.findall(txt)):
        nome = cand.strip(" .")
        if nome and eh_nome_proprio(nome) and len(nome) <= 45:
            return nome

    achados = RE_MUNICIPAL_DE.findall(txt)
    if achados:
        return achados[-1].strip()
    for cand in reversed(RE_DE.findall(txt)):
        nome = cand.strip(" .")
        if (nome and eh_nome_proprio(nome) and len(nome) <= 45
                and nome.lower() not in NAO_MUNICIPIO
                and not re.search(r"\d|R\$", nome)):
            return nome
    return ""

def extrair_objeto(txt):
    obj = RE_PREAMBULO.sub("", txt)
    if re.search(r"\brecursos\b", obj, re.I):
        obj = RE_RECURSOS.sub("", obj, count=1)
    obj = RE_VALOR_TXT.sub(" ", obj)
    obj = RE_ORCAMENTO.sub(" ", obj)
    obj = RE_LOCAL_FINAL.sub("", obj)
    obj = RE_BENEF.sub("", obj)
    obj = RE_UF_FINAL.sub("", obj)
    obj = RE_ABERTURA.sub("", obj, count=1)
    return re.sub(r"\s+", " ", obj).strip(" ,.")

def inferir_secretaria(txt):
    for padrao, nome in REGRAS_SECRETARIA:
        if re.search(padrao, txt, re.I):
            return nome
    return ""

def pede_recursos(txt):
    return bool(RE_PEDE_RECURSOS.search(txt or ""))

SITE = "https://sempapel.al.sp.gov.br"

def pagina_processo(id_alesp):
    r = requests.get(f"{SITE}/Sistema/Protocolo/Processo2/Digital.aspx",
                     params={"id": id_alesp}, timeout=30)
    r.raise_for_status()
    return BeautifulSoup(r.text, "html.parser")

def numero_processo(soup):
    titulo = soup.find(id="tituloProcesso")
    txt = titulo.get_text(" ", strip=True) if titulo else ""
    m = re.search(r"PROCESSO\s*-\s*(\d+/\d{4})", txt)
    return m.group(1) if m else ""

def parse(pub):
    soup = BeautifulSoup(pub["content"], "html.parser")
    for p in soup.find_all("p"):
        strong = p.find("strong")
        if not strong:
            continue
        titulo = strong.get_text(strip=True)
        m = re.match(r"Indicação\s+(\d+)/(\d{4})\s*-\s*(.+)", titulo)
        if not m:
            continue
        link = p.find("span")
        ementa = " ".join(
            t for t in p.stripped_strings
            if t != titulo and not t.startswith("http")
        )
        link_txt = link.get_text(strip=True) if link else ""
        objeto = extrair_objeto(ementa)
        yield {
            "data_publicacao": pub["date"],
            "numero": int(m.group(1)),
            "ano": int(m.group(2)),
            "autor": m.group(3).strip(),
            "id_alesp": extrair_id_alesp(link_txt),
            "municipio": extrair_municipio(ementa),
            "objeto": objeto,
            "secretaria_provavel": inferir_secretaria(objeto or ementa),
            "pede_recursos": pede_recursos(ementa),
            "valor": extrair_valor(ementa),
            "ementa": ementa,
            "slug": pub["slug"],
        }

def chaves_existentes(saida):
    try:
        with open(saida, newline="", encoding="utf-8-sig") as f:
            return {(int(r["numero"]), int(r["ano"])) for r in csv.DictReader(f)}
    except FileNotFoundError:
        return set()

def main(de=None, ate=None, saida="indicacoes.csv"):
    hoje = date.today()
    de = de or (hoje - timedelta(days=5)).isoformat()
    ate = ate or hoje.isoformat()
    slugs = listar_slugs(de, ate)
    campos = ["data_publicacao", "numero", "ano", "autor", "id_alesp", "numero_processo", "municipio",
              "objeto", "secretaria_provavel", "pede_recursos","valor", "ementa", "slug"]
    vistos = chaves_existentes(saida)
    ja_existe = bool(vistos)
    with open(saida, "a" if ja_existe else "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=campos)
        if not ja_existe:
            w.writeheader()
        for slug in sorted(slugs):
            pub = baixar(slug)
            print(f"baixou publicação de {pub["date"]}")
            for row in parse(pub):
                chave = (row["numero"], row["ano"])
                if chave not in vistos:
                    vistos.add(chave)
                    try:
                        row["numero_processo"] = numero_processo(pagina_processo(row["id_alesp"]))
                        time.sleep(0.5)
                    except Exception:
                        row["numero_processo"] = ""
                    w.writerow(row)
            time.sleep(0.5)
    print(f"{len(vistos)} indicações salvas em {saida}")

if __name__ == "__main__":
    main()
    #main("2026-11-01", "2026-12-31")
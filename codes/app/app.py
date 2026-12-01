"""
Aplicação da estação SIT: mostra o histórico do ThingSpeak e o que a estação publica no MQTT.

A estação guarda as leituras quando está sem rede e manda tudo quando o roteador aparece, então o ThingSpeak
tem o histórico completo, com as regas e o que aconteceu (reinícios, decisões do modelo).

A aplicação também é um cliente MQTT: assina os tópicos da estação no broker HiveMQ, mostra as mensagens ao
vivo e tem um botão que publica "regar". As leituras que chegam pelo MQTT também entram nos gráficos, então a
página continua atualizada mesmo se o ThingSpeak atrasar.

Rodar:  streamlit run codes/app/app.py
"""
import ssl
import time

import altair as alt
import paho.mqtt.client as mqtt
import pandas as pd
import requests
import streamlit as st

BROKER = "broker.hivemq.com"   # broker MQTT público (o mesmo da estação)
PORTA = 8883                   # MQTT com criptografia (TLS)
TOPICO = "sit/ufc-pi4/estacao01"
CANAL = 3601200        # canal público do ThingSpeak (não precisa de chave para ler)
ML_POR_SEGUNDO = 20    # vazão aproximada da bomba; medir no vaso e ajustar
CAMPOS = {
    "field1": "solo_pct", "field2": "u", "field3": "u_1h", "field4": "temp_c",
    "field5": "umid_ar_pct", "field6": "vpd_kpa", "field7": "rega_ms", "field8": "boot",
}
# Posição de cada coluna na linha que a estação publica no MQTT (a mesma linha da fila, 14 campos)
POSICAO = {"boot": 0, "solo_pct": 5, "temp_c": 6, "umid_ar_pct": 7, "vpd_kpa": 8, "u": 10, "u_1h": 11, "rega_ms": 12}


@st.cache_data(ttl=60)  # busca de novo no máximo uma vez por minuto
def carregar(quantas):
    """As últimas entradas do ThingSpeak (leituras e eventos). Sem resposta, devolve uma tabela vazia."""
    url = f"https://api.thingspeak.com/channels/{CANAL}/feeds.json"
    try:
        resposta = requests.get(url, params={"results": quantas, "status": "true"}, timeout=15)
        df = pd.DataFrame(resposta.json()["feeds"])
    except (requests.RequestException, ValueError, KeyError):
        return pd.DataFrame()
    if df.empty:
        return df
    df = df.rename(columns=CAMPOS)
    # Fortaleza fica sempre em UTC-3 (sem horário de verão)
    df["hora"] = pd.to_datetime(df["created_at"], utc=True).dt.tz_localize(None) - pd.Timedelta(hours=3)
    df["status"] = df.get("status", pd.Series(dtype=str)).fillna("")
    return df


@st.cache_resource  # um cliente só, que fica conectado enquanto a aplicação estiver aberta
def conectar_mqtt():
    mensagens = []  # (hora, tópico, mensagem), a mais nova no fim
    cliente = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"sit-app-{int(time.time())}")  # nome único
    cliente.tls_set(cert_reqs=ssl.CERT_NONE)  # criptografa, sem conferir o certificado (como na ESP)
    cliente.tls_insecure_set(True)
    # Ao conectar, assina todos os tópicos da estação ("#" = tudo que estiver abaixo de TOPICO)
    cliente.on_connect = lambda c, dados, flags, codigo, prop: c.subscribe(TOPICO + "/#")
    # Cada mensagem que chega vai para a lista
    cliente.on_message = lambda c, dados, msg: mensagens.append(
        (time.strftime("%H:%M:%S"), msg.topic.split("/")[-1], msg.payload.decode(errors="replace")))
    try:
        cliente.connect(BROKER, PORTA)
    except OSError:
        pass  # sem internet agora: o loop abaixo tenta de novo sozinho
    cliente.loop_start()  # recebe as mensagens em segundo plano (e reconecta se cair)
    return cliente, mensagens


def leituras_mqtt(mensagens):
    """As linhas que chegaram pelo MQTT desde que a aplicação abriu, com as mesmas colunas do ThingSpeak."""
    linhas = []
    for _, topico, texto in list(mensagens):
        c = texto.split(",", 13)  # 14 campos; o último é o evento
        if topico != "leituras" or len(c) < 14 or not c[2].isdigit() or int(c[2]) < 1700000000:
            continue  # sem a hora da estação não dá para pôr no gráfico
        linha = {coluna: c[i] for coluna, i in POSICAO.items()}
        linha["hora"] = pd.to_datetime(int(c[2]), unit="s") - pd.Timedelta(hours=3)  # epoch -> hora de Fortaleza
        linha["status"] = c[13]
        linhas.append(linha)
    return pd.DataFrame(linhas)


st.set_page_config(page_title="SIT", page_icon="🍅")
st.title("🍅 SIT: irrigação do tomateiro")
n = st.sidebar.number_input("Últimas N leituras nos gráficos", min_value=6, max_value=3000, value=60, step=6,
                            help="Uma leitura a cada 10 min: 6 = 1 h, 60 = 10 h, 144 = 1 dia")
cliente, mensagens = conectar_mqtt()

# Junta o histórico do ThingSpeak com o que chegou pelo MQTT: se o ThingSpeak atrasar, o MQTT cobre
partes = [d for d in (carregar(min(8000, 2 * n + 50)), leituras_mqtt(mensagens)) if not d.empty]
if not partes:
    st.warning("Ainda não chegou nenhum dado (nem do ThingSpeak nem do MQTT).")
    st.stop()
df = pd.concat(partes).drop_duplicates(subset="hora").sort_values("hora")  # a mesma linha pode vir pelos dois
for coluna in CAMPOS.values():
    df[coluna] = pd.to_numeric(df[coluna], errors="coerce")
df["status"] = df["status"].fillna("")

leituras = df.dropna(subset=["solo_pct"]).tail(n)  # só as N últimas leituras
if not leituras.empty:
    df = df[df["hora"] >= leituras["hora"].iloc[0]]  # regas e eventos do mesmo período
agora = pd.Timestamp.now("UTC").tz_localize(None) - pd.Timedelta(hours=3)
minutos = (agora - df["hora"].iloc[-1]).total_seconds() / 60

# ---------- Situação agora ----------
st.subheader("Agora")
if minutos > 15:
    st.info(f"Última notícia há {minutos:.0f} min: a estação está sem rede ou desligada. "
            "Ela continua regando e manda o que guardou quando o roteador aparecer.")
else:
    st.success(f"Estação conectada (última notícia há {minutos:.0f} min).")
if not leituras.empty:
    ultima = leituras.iloc[-1]
    c = st.columns(4)
    c[0].metric("Umidade do solo", f"{ultima.solo_pct:.0f} %")
    c[1].metric("Índice u", f"{ultima.u:.2f}", help="1 = vaso cheio, 0 = hora de regar")
    c[2].metric("u previsto em 1 h", f"{ultima.u_1h:.2f}", help="Se for 0 ou menos, a estação rega")
    c[3].metric("Ar", f"{ultima.temp_c:.1f} °C", f"{ultima.umid_ar_pct:.0f} % de umidade", delta_color="off")

# ---------- Ao vivo pelo MQTT ----------
st.subheader("Ao vivo (MQTT)")
st.caption("Mensagens que a estação publica no broker desde que a aplicação abriu (atualize a página para ver as novas).")
if st.button("💧 Regar agora (publica \"regar\" no MQTT)"):
    cliente.publish(TOPICO + "/comando", "regar")
    st.success("Comando enviado: a estação dá uma dose de 1 s e responde com \"rega manual (mqtt)\".")
    time.sleep(2)  # dá tempo de a resposta da estação chegar
st.dataframe(pd.DataFrame(mensagens[::-1], columns=["hora", "tópico", "mensagem"]), hide_index=True, width="stretch")

# ---------- Umidade do vaso e previsão do modelo ----------
st.subheader("Umidade do vaso")
st.caption("u = 1: vaso cheio. u = 0 (linha vermelha): hora de regar. A linha tracejada é a previsão para daqui a 1 h.")
if not leituras.empty:
    st.caption(f"{len(leituras)} leituras, de {leituras['hora'].iloc[0]:%d/%m %H:%M} a {leituras['hora'].iloc[-1]:%d/%m %H:%M}.")
base = alt.Chart(leituras).encode(x=alt.X("hora:T", title=None))
grafico = (
    base.mark_line().encode(y=alt.Y("u:Q", title="índice u"))
    + base.mark_line(strokeDash=[4, 3], color="gray").encode(y="u_1h:Q")
    + alt.Chart(pd.DataFrame({"y": [0]})).mark_rule(color="red").encode(y="y:Q")
)
st.altair_chart(grafico, width="stretch")

st.subheader("Ar")
st.line_chart(leituras.set_index("hora")[["temp_c", "umid_ar_pct"]])

# ---------- Regas ----------
st.subheader("Regas")
regas = df[df["rega_ms"] > 0]
c = st.columns(3)
c[0].metric("Regas", len(regas))
c[1].metric("Água (aprox.)", f"{regas['rega_ms'].sum() / 1000 * ML_POR_SEGUNDO:.0f} mL")
c[2].metric("Automáticas", int(regas["status"].str.contains("automatica").sum()))
st.dataframe(regas[["hora", "rega_ms", "status"]].iloc[::-1], hide_index=True, width="stretch")

# ---------- Eventos ----------
st.subheader("Eventos")
st.caption("Reinícios (com o motivo), conexões e as vezes em que o modelo quis regar mas uma regra de segurança segurou.")
eventos = df[df["status"] != ""][["hora", "boot", "status"]]
st.dataframe(eventos.iloc[::-1], hide_index=True, width="stretch")

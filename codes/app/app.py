"""
Aplicação da estação SIT: mostra o que a estação mandou para o ThingSpeak.

A estação guarda as leituras quando está sem rede e manda tudo quando o roteador aparece, então esta
página mostra o histórico completo, com as regas e o que aconteceu (reinícios, decisões do modelo).

Ela também é um cliente MQTT: assina os tópicos da estação no broker HiveMQ, mostra as mensagens ao vivo e
tem um botão que publica "regar".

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


@st.cache_data(ttl=60)  # busca de novo no máximo uma vez por minuto
def carregar(dias):
    url = f"https://api.thingspeak.com/channels/{CANAL}/feeds.json"
    resposta = requests.get(url, params={"days": dias, "results": 8000, "status": "true"}, timeout=15)
    df = pd.DataFrame(resposta.json()["feeds"])
    if df.empty:
        return df
    df = df.rename(columns=CAMPOS)
    # Fortaleza fica sempre em UTC-3 (sem horário de verão)
    df["hora"] = pd.to_datetime(df["created_at"], utc=True).dt.tz_localize(None) - pd.Timedelta(hours=3)
    for coluna in CAMPOS.values():
        df[coluna] = pd.to_numeric(df[coluna], errors="coerce")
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


st.set_page_config(page_title="SIT", page_icon="🍅")
st.title("🍅 SIT: irrigação do tomateiro")
dias = st.sidebar.slider("Dias de histórico", 1, 30, 2)
df = carregar(dias)
if df.empty:
    st.warning("Ainda não chegou nenhum dado neste período.")
    st.stop()

leituras = df.dropna(subset=["solo_pct"])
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
cliente, mensagens = conectar_mqtt()
if st.button("💧 Regar agora (publica \"regar\" no MQTT)"):
    cliente.publish(TOPICO + "/comando", "regar")
    st.success("Comando enviado: a estação dá uma dose de 1 s e responde com \"rega manual (mqtt)\".")
    time.sleep(2)  # dá tempo de a resposta da estação chegar
st.dataframe(pd.DataFrame(mensagens[::-1], columns=["hora", "tópico", "mensagem"]), hide_index=True, width="stretch")

# ---------- Umidade do vaso e previsão do modelo ----------
st.subheader("Umidade do vaso")
st.caption("u = 1: vaso cheio. u = 0 (linha vermelha): hora de regar. A linha tracejada é a previsão para daqui a 1 h.")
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

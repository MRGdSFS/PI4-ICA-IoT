"""
Aplicação da estação SIT: mostra o que a estação mandou para o ThingSpeak.

A estação guarda as leituras quando está sem rede e manda tudo quando o roteador aparece, então esta
página mostra o histórico completo, com as regas e o que aconteceu (reinícios, decisões do modelo).

Rodar:  streamlit run codes/app/app.py
"""
import altair as alt
import pandas as pd
import requests
import streamlit as st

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

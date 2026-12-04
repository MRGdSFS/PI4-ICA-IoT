"""
Ponte provisória MQTT -> ThingSpeak.

Em 30/11/2026 o envio em lote do ThingSpeak (bulk update, que a estação usa) passou a responder "success"
sem gravar nada. Enquanto ele não volta, este script, rodando no notebook, escuta as linhas que a estação
publica no MQTT e grava cada uma no ThingSpeak pela gravação simples (update.json), que continua funcionando.

Rodar:  python codes/app/ponte_thingspeak.py
Precisa do paho-mqtt e do requests, e da chave de escrita no secrets.h do firmware.
"""
import queue
import re
import ssl
import time
from pathlib import Path

import paho.mqtt.client as mqtt
import requests

BROKER = "broker.hivemq.com"
PORTA = 8883
TOPICO = "sit/ufc-pi4/estacao01/leituras"
SEGREDOS = Path(__file__).resolve().parents[1] / "firmware" / "sit_estacao" / "secrets.h"
CHAVE = re.search(r'#define\s+THINGSPEAK_CHAVE\s+"([^"]+)"', SEGREDOS.read_text(encoding="utf-8")).group(1)
# Posição de cada campo do ThingSpeak na linha da estação (a mesma linha da fila, 14 campos)
POSICAO = {"field1": 5, "field2": 10, "field3": 11, "field4": 6, "field5": 7, "field6": 8, "field7": 12, "field8": 0}

fila = queue.Queue()  # (hora em que chegou, linha) que ainda não foram gravadas

cliente = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f"sit-ponte-{int(time.time())}")
cliente.tls_set(cert_reqs=ssl.CERT_NONE)
cliente.tls_insecure_set(True)
cliente.on_connect = lambda c, dados, flags, codigo, prop: (print("conectado ao broker", flush=True), c.subscribe(TOPICO))
cliente.on_message = lambda c, dados, msg: fila.put((time.time(), msg.payload.decode(errors="replace")))
while True:
    try:
        cliente.connect(BROKER, PORTA)
        break
    except OSError:
        time.sleep(10)  # sem internet: tenta de novo
cliente.loop_start()  # recebe em segundo plano (e reconecta se cair)

ultima = 0  # horário da última linha gravada (o ThingSpeak exige horários diferentes)
while True:
    chegou, linha = fila.get()  # espera a próxima linha
    c = linha.split(",", 13)
    if len(c) < 14:
        continue
    # Horário da própria estação, se o relógio dela veio da internet; senão, a hora em que a linha chegou
    hora = int(c[2]) if c[3] == "1" and c[2].isdigit() else int(chegou)
    hora = max(hora, ultima + 1)
    dados = {"api_key": CHAVE, "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(hora))}
    dados.update({campo: c[i] for campo, i in POSICAO.items() if c[i]})
    if c[13]:
        dados["status"] = c[13]
    for tentativa in range(3):
        try:
            gravou = "entry_id" in requests.post("https://api.thingspeak.com/update.json", json=dados, timeout=15).text
        except requests.RequestException:
            gravou = False
        print(time.strftime("%H:%M:%S"), "gravou" if gravou else "falhou", time.strftime("%H:%M:%S", time.localtime(hora)),
              "| u", c[10] or "-", "|", c[13], flush=True)
        time.sleep(16)  # o ThingSpeak aceita uma gravação a cada 15 s
        if gravou:
            ultima = hora
            break

// Copie este arquivo para "secrets.h" (mesma pasta) e preencha.
// O secrets.h está no .gitignore e não vai para o GitHub.
#pragma once

// Duas redes Wi-Fi de 2,4 GHz. A estação começa pela primeira; sem rede por 1 min, tenta a outra.
// Ela funciona sem rede nenhuma e manda os dados quando uma delas aparece.
#define WIFI_SSID   "nome-da-rede"
#define WIFI_SENHA  "senha-da-rede"
#define WIFI2_SSID  "nome-da-outra-rede"
#define WIFI2_SENHA "senha-da-outra-rede"

// ThingSpeak: Channel ID e Write API Key do canal (aba "API Keys")
#define THINGSPEAK_CANAL "000000"
#define THINGSPEAK_CHAVE "CHAVE-DE-ESCRITA"

// MQTT: a estação publica cada leitura e escuta comandos (o teste_bomba também usa)
#define MQTT_HOST    "broker.hivemq.com"
#define MQTT_PORTA   8883  // TLS; a 1883 costuma ser bloqueada em redes de universidade
#define MQTT_USUARIO ""
#define MQTT_SENHA   ""

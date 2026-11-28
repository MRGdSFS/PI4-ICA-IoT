// Copie este arquivo para "secrets.h" (mesma pasta) e preencha.
// O secrets.h está no .gitignore e não vai para o GitHub.
#pragma once

// Rede Wi-Fi de 2,4 GHz (o roteador ou o celular). A estação funciona sem ela e manda os dados quando ela aparece.
#define WIFI_SSID  "nome-da-rede"
#define WIFI_SENHA "senha-da-rede"

// ThingSpeak: Channel ID e Write API Key do canal (aba "API Keys")
#define THINGSPEAK_CANAL "000000"
#define THINGSPEAK_CHAVE "CHAVE-DE-ESCRITA"

// Só para o codes/firmware/teste_bomba (manda o registro do teste por MQTT)
#define MQTT_HOST    "broker.hivemq.com"
#define MQTT_PORTA   8883  // TLS; a 1883 costuma ser bloqueada em redes de universidade
#define MQTT_USUARIO ""
#define MQTT_SENHA   ""

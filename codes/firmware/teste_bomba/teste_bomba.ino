// SIT - teste da bomba alimentada junto com a ESP (por exemplo, no carregador)
//
// Depois que a placa ligar, aperte o botão BOOT uma vez: ela faz N_PULSOS pulsos de DOSE_MS, um a cada
// INTERVALO_MS, alternando: pulsos ímpares com partida suave (PWM), pares ligando direto.
// Se a placa cair no meio de um pulso, ela anota a queda e continua o teste do pulso seguinte sozinha.
// Cada pulso, cada queda e cada vez que a placa liga (com o motivo do último reinício) ficam anotados em
// /teste.txt, na memória flash. Depois ligue no PC e mande "d" pelo Serial para ver o registro.
//
// Com USAR_WIFI, o Wi-Fi fica ligado o tempo todo (sem desligar e religar) e cada linha do registro também
// vai por MQTT para <base>/teste/log, para acompanhar o teste ao vivo.
//
// Comandos pelo Serial: "d" mostra o registro | "apagar" apaga o registro e para o teste | "t" começa o teste | "r" um pulso só
//
// Mesma ligação e mesmas proteções do sit_estacao.ino: partida suave, detector de queda de tensão sem
// reações e watchdog.

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <esp_timer.h>
#include <esp_task_wdt.h>
#include "soc/soc.h"
#include "soc/rtc_cntl_reg.h"
#include "secrets.h"

#define USAR_WIFI true

#define PINO_BOMBA 6  // base do transistor
#define PINO_BOTAO 0  // botão BOOT da placa

const int N_PULSOS = 20;
const unsigned long DOSE_MS = 1000;
const unsigned long INTERVALO_MS = 15000;
const unsigned long LOOP_TRAVADO_MS = 30000;  // o loop parado por mais que isso reinicia a placa
const char* ARQUIVO = "/teste.txt";

#define TOPICO_BASE "sit/ufc-pi4/estacao01"
const char* TOPICO_LOG    = TOPICO_BASE "/teste/log";
const char* TOPICO_STATUS = TOPICO_BASE "/teste/status";

WiFiClientSecure wifiClient;
PubSubClient mqtt(wifiClient);
Preferences prefs;  // guarda o andamento do teste na flash, para continuar depois de uma queda

uint32_t numeroBoot = 0;
esp_timer_handle_t timerBomba = nullptr;  // desliga a bomba no fim da dose, mesmo se o loop atrasar
esp_timer_handle_t timerLoop = nullptr;   // vigia se o loop continua rodando
volatile unsigned long ultimoLoop = 0;
RTC_NOINIT_ATTR uint32_t marcaLoopTravado;  // sobrevive ao reinício: avisa no próximo boot que o loop travou
const uint32_t MARCA = 0x5A17C0DE;

bool bombaLigada = false;
unsigned long desligarEm = 0;
int pulso = 0;                  // próximo pulso do teste (0 = teste parado)
unsigned long proximoPulso = 0;
bool wifiConectado = false;
unsigned long ultimaTentativaMqtt = 0;

const char* motivoReset() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON:  return "energia ou botao RST";
    case ESP_RST_SW:       return "software";
    case ESP_RST_PANIC:    return "erro no programa";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT:      return "watchdog (travou)";
    case ESP_RST_BROWNOUT: return "queda de tensao";
    case ESP_RST_USB:      return "USB";
    default:               return "outro";
  }
}

// Anota uma linha no registro (e mostra no Serial e manda por MQTT, se houver)
void anotar(const String& texto) {
  String linha = "boot " + String(numeroBoot) + " | " + String(millis() / 1000.0, 1) + " s | " + texto;
  Serial.println(linha);
  File f = LittleFS.open(ARQUIVO, FILE_APPEND);
  if (f) {
    f.println(linha);
    f.close();
  }
  if (USAR_WIFI && mqtt.connected()) mqtt.publish(TOPICO_LOG, linha.c_str());
}

void escreverBomba(int forca) {
  ledcWrite(PINO_BOMBA, forca);
}

void ligarBomba(unsigned long ms, bool suave = true) {
  if (suave) {
    for (int forca = 64; forca < 255; forca += 16) {  // partida suave (~0,3 s)
      escreverBomba(forca);
      delay(25);
    }
  }
  escreverBomba(255);
  esp_timer_start_once(timerBomba, (uint64_t)ms * 1000);
  bombaLigada = true;
  desligarEm = millis() + ms;
}

void mostrarRegistro() {
  Serial.setTxTimeoutMs(200);  // aqui é melhor esperar o PC do que perder linhas
  Serial.println("---INICIO---");
  File f = LittleFS.open(ARQUIVO, FILE_READ);
  if (f) {
    uint8_t bloco[128];
    while (f.available()) {
      size_t n = f.read(bloco, sizeof(bloco));
      Serial.write(bloco, n);
      ultimoLoop = millis();
    }
    f.close();
  }
  Serial.println("---FIM---");
  Serial.setTxTimeoutMs(0);
}

void comecarTeste() {
  if (pulso != 0) return;
  anotar("teste comecou: " + String(N_PULSOS) + " pulsos de " + String(DOSE_MS) + " ms" +
         (USAR_WIFI ? " | Wi-Fi ligado" : " | sem Wi-Fi"));
  pulso = 1;
  prefs.putInt("pulso", pulso);
  prefs.putInt("andamento", 0);
  prefs.putInt("quedas", 0);
  proximoPulso = millis();
}

void pararTeste() {
  pulso = 0;
  prefs.putInt("pulso", 0);
  prefs.putInt("andamento", 0);
}

void lerSerial() {
  if (!Serial.available()) return;
  String cmd = Serial.readStringUntil('\n');
  cmd.trim();
  if (cmd == "d") mostrarRegistro();
  else if (cmd == "apagar") {
    pararTeste();
    LittleFS.remove(ARQUIVO);
    anotar("registro apagado");
  }
  else if (cmd == "t") comecarTeste();
  else if (cmd == "r" && !bombaLigada) {
    anotar("pulso avulso: ligou");
    ligarBomba(DOSE_MS);
  }
}

// Wi-Fi sempre ligado: só acompanha o estado e mantém o MQTT conectado
void cuidarDaRede() {
  bool agora = (WiFi.status() == WL_CONNECTED);
  if (agora != wifiConectado) {
    wifiConectado = agora;
    anotar(agora ? "wifi conectou (RSSI " + String(WiFi.RSSI()) + ")" : "wifi caiu");
  }
  if (!agora || mqtt.connected() || millis() - ultimaTentativaMqtt < 5000) return;
  ultimaTentativaMqtt = millis();
  String id = "sit-teste-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  if (mqtt.connect(id.c_str(), TOPICO_STATUS, 1, true, "offline")) {
    mqtt.publish(TOPICO_STATUS, "online", true);
    anotar("mqtt conectou");
  }
}

void setup() {
  // Mesmas proteções do sit_estacao.ino (ver os comentários lá)
  CLEAR_PERI_REG_MASK(RTC_CNTL_INT_ENA_REG, RTC_CNTL_BROWN_OUT_INT_ENA);
  CLEAR_PERI_REG_MASK(RTC_CNTL_BROWN_OUT_REG, RTC_CNTL_BROWN_OUT_RST_ENA | RTC_CNTL_BROWN_OUT_ANA_RST_EN |
                                              RTC_CNTL_BROWN_OUT_PD_RF_ENA | RTC_CNTL_BROWN_OUT_CLOSE_FLASH_ENA);
  ledcAttach(PINO_BOMBA, 5000, 8);
  escreverBomba(0);
  esp_timer_create_args_t args = {};
  args.callback = [](void*) { escreverBomba(0); };
  args.name = "bomba";
  esp_timer_create(&args, &timerBomba);
  esp_task_wdt_config_t wdt = { .timeout_ms = 1000, .idle_core_mask = 1, .trigger_panic = true };
  esp_task_wdt_reconfigure(&wdt);

  // Vigia do loop: com Wi-Fi o loop pode demorar alguns segundos (conexão MQTT), então o watchdog de 1 s
  // não serve para ele. Este timer reinicia a placa se o loop ficar parado mais que LOOP_TRAVADO_MS.
  esp_timer_create_args_t vigia = {};
  vigia.callback = [](void*) {
    if (millis() - ultimoLoop > LOOP_TRAVADO_MS) {
      escreverBomba(0);
      marcaLoopTravado = MARCA;
      esp_restart();
    }
  };
  vigia.name = "vigia";
  esp_timer_create(&vigia, &timerLoop);
  esp_timer_start_periodic(timerLoop, 5000000);  // a cada 5 s

  pinMode(PINO_BOTAO, INPUT_PULLUP);
  Serial.begin(115200);
  Serial.setTxTimeoutMs(0);

  prefs.begin("teste", false);
  numeroBoot = prefs.getUInt("boots", 0) + 1;  // contador de boots, guardado na flash
  prefs.putUInt("boots", numeroBoot);

  LittleFS.begin(true);  // formata na primeira vez
  anotar(String("placa ligou (ultimo reinicio: ") + motivoReset() + ")");
  if (esp_reset_reason() == ESP_RST_SW && marcaLoopTravado == MARCA) anotar("o loop tinha travado por mais de 30 s");
  marcaLoopTravado = 0;

  // Se a placa caiu no meio de um teste, anota a queda e continua do pulso seguinte
  int andamento = prefs.getInt("andamento", 0);
  if (andamento > 0) {
    int quedas = prefs.getInt("quedas", 0) + 1;
    prefs.putInt("quedas", quedas);
    prefs.putInt("andamento", 0);
    anotar("QUEDA no pulso " + String(andamento) + (andamento % 2 ? " (suave)" : " (direto)") +
           " | quedas no teste: " + String(quedas));
  }
  pulso = prefs.getInt("pulso", 0);
  if (pulso > 0) {
    anotar("continuando o teste no pulso " + String(pulso));
    proximoPulso = millis() + 5000;
  }

  if (USAR_WIFI) {
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_SSID, WIFI_SENHA);
    wifiClient.setInsecure();
    mqtt.setServer(MQTT_HOST, MQTT_PORTA);
  } else {
    enableLoopWDT();  // sem Wi-Fi, o loop nunca demora: o watchdog de 1 s também vigia o loop
  }
}

void loop() {
  ultimoLoop = millis();
  if (USAR_WIFI) {
    cuidarDaRede();
    mqtt.loop();
  }
  lerSerial();
  if (digitalRead(PINO_BOTAO) == LOW) comecarTeste();

  if (bombaLigada && (long)(millis() - desligarEm) >= 0) {
    escreverBomba(0);
    bombaLigada = false;
    prefs.putInt("andamento", 0);
    anotar("  desligou");
  }

  if (pulso > 0 && !bombaLigada && (long)(millis() - proximoPulso) >= 0) {
    if (pulso > N_PULSOS) {
      anotar("teste terminou | quedas: " + String(prefs.getInt("quedas", 0)) + " em " + String(N_PULSOS) + " pulsos");
      pararTeste();
    } else {
      bool suave = (pulso % 2 == 1);
      anotar("pulso " + String(pulso) + "/" + String(N_PULSOS) + (suave ? " (suave)" : " (direto)") + ": ligou");
      prefs.putInt("andamento", pulso);  // se a placa cair agora, o próximo boot sabe em qual pulso foi
      prefs.putInt("pulso", pulso + 1);
      ligarBomba(DOSE_MS, suave);
      pulso++;
      proximoPulso = millis() + INTERVALO_MS;
    }
  }
}

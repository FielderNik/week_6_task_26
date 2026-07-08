# День 26, 27, 28. Запуск локальной LLM

Цель задания: запустить локальную LLM, проверить доступ через CLI и HTTP API, а затем подключить ее к `chat_template`.

## Что используется

- Runtime: Ollama
- Основная локальная модель: `qwen3:4b`
- HTTP API: `http://localhost:11434/v1`
- UI: `chat_template`

`chat_template` уже работает с OpenAI-compatible API, поэтому локальная модель подключается через провайдера `Local`.

## Установка и запуск Ollama

Установи Ollama для macOS с официального сайта:

```text
https://ollama.com/download
```

Скачай модель:

```bash
ollama pull qwen3:4b
```

Проверка через CLI:

```bash
ollama run qwen3:4b
```

Пример простого запроса в CLI:

```text
Ответь одним предложением: что такое локальная LLM?
```

Если Ollama не запущен как macOS-приложение, запусти сервер:

```bash
ollama serve
```

## Проверка HTTP API

Список доступных моделей:

```bash
curl http://localhost:11434/v1/models
```

Простой запрос:

```bash
curl http://localhost:11434/v1/chat/completions \
  -H "Content-Type: application/json" \
  -d '{
    "model": "qwen3:4b",
    "messages": [
      { "role": "user", "content": "Сколько будет 17 * 23? Ответь только числом." }
    ],
    "stream": false
  }'
```

## Подключение к `chat_template`

Перейди в папку чата:

```bash
cd chat_template
```

Установи зависимости:

```bash
npm install
```

Создай локальный env-файл, если его еще нет:

```bash
cp .env.example .env.local
```

Для локальной модели укажи:

```env
VITE_AI_PROVIDER=local
VITE_LOCAL_LLM_BASE_URL=http://localhost:11434/v1
VITE_LOCAL_LLM_MODEL=qwen3:4b
VITE_LOCAL_LLM_API_KEY=
```

Запусти чат:

```bash
npm run dev
```

Открой адрес, который покажет Vite, обычно:

```text
http://localhost:5173/
```

В правой панели можно выбрать:

- облачного провайдера: `DeepSeek` или `OpenRouter`;
- локального провайдера: `Local`;
- локальную модель, например `qwen3:4b`.

## Три запроса для проверки

Простой:

```text
Сколько будет 17 * 23? Ответь только числом.
```

Средний:

```text
Кратко объясни разницу между локальной LLM и облачной LLM.
```

Сложный:

```text
Составь план подключения Ollama к Vite chat-приложению через OpenAI-compatible API. Укажи проверки CLI, HTTP API и UI.
```

## Проверка проекта

После изменений в `chat_template` запусти:

```bash
cd chat_template
npm run build
```

## Если модель не найдена

Ошибка вида:

```text
model 'llama3.1' not found
```

означает, что чат отправляет имя модели, которой нет в локальном Ollama.

Проверь, какие модели скачаны:

```bash
curl http://localhost:11434/v1/models
```

Затем выбери существующую модель в UI или обнови `.env.local`:

```env
VITE_LOCAL_LLM_MODEL=qwen3:4b
```

После изменения `.env.local` перезапусти `npm run dev`.

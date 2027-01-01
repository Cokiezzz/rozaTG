#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Telegram-бот для отправки 3D-розы Mini App (как в референс-видео @AniSmiBot).
Работает на чистой стандартной библиотеке Python 3 (без pip install зависимостей).

Поддерживает:
1. Личный чат с ботом (/start) -> отправляет «для тебя 🌹» с кнопкой «открыть» (WebApp).
2. Инлайн-режим в любом чате (@ИмяБота) -> отправляет «для тебя 🌹» с кнопкой «открыть»
   через Direct Link Mini App (https://t.me/<bot>/<app_short_name>), как в видео.
"""

import base64
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BOT_TOKEN = os.environ.get("BOT_TOKEN", "").strip()
WEBAPP_URL = os.environ.get("WEBAPP_URL", "").strip()
# Короткое имя Mini App из @BotFather (/newapp), например "rose" или "bloom"
APP_SHORT_NAME = os.environ.get("APP_SHORT_NAME", "rose").strip()


def tg_api(method: str, payload: dict | None = None) -> dict:
    url = f"https://api.telegram.org/bot{BOT_TOKEN}/{method}"
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"

    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data else "GET")
    with urllib.request.urlopen(req, timeout=40) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    if not body.get("ok"):
        raise RuntimeError(f"Telegram API error on {method}: {body}")
    return body["result"]


def encode_start_param(text: str) -> str:
    raw = text.strip().encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def build_webapp_url(custom_text: str = "") -> str:
    if not custom_text.strip():
        return WEBAPP_URL
    sep = "&" if "?" in WEBAPP_URL else "?"
    return f"{WEBAPP_URL}{sep}text={urllib.parse.quote(custom_text.strip())}"


def build_direct_miniapp_link(bot_username: str, custom_text: str = "") -> str:
    base = f"https://t.me/{bot_username}/{APP_SHORT_NAME}"
    if custom_text.strip():
        param = encode_start_param(custom_text.strip())
        if len(param) <= 64:
            return f"{base}?startapp={param}"
    return base


def handle_message(msg: dict) -> None:
    chat_id = msg["chat"]["id"]
    text = (msg.get("text") or "").strip()

    custom_phrase = ""
    if text.startswith("/start"):
        parts = text.split(maxsplit=1)
        if len(parts) > 1:
            custom_phrase = parts[1].strip()
    elif text and not text.startswith("/"):
        custom_phrase = text[:40]

    caption = f"{custom_phrase} 🌹" if custom_phrase else "для тебя 🌹"
    app_url = build_webapp_url(custom_phrase)

    tg_api(
        "sendMessage",
        {
            "chat_id": chat_id,
            "text": caption,
            "reply_markup": {
                "inline_keyboard": [
                    [
                        {
                            "text": "открыть",
                            "web_app": {"url": app_url},
                        }
                    ]
                ]
            },
        },
    )


def handle_inline_query(iq: dict, bot_username: str) -> None:
    query_id = iq["id"]
    custom_phrase = (iq.get("query") or "").strip()[:36]

    message_text = f"{custom_phrase} 🌹" if custom_phrase else "для тебя 🌹"
    title = f"Отправить 3D-розу: «{message_text}»"
    direct_url = build_direct_miniapp_link(bot_username, custom_phrase)

    results = [
        {
            "type": "article",
            "id": "rose_card_1",
            "title": title,
            "description": "Нажми, чтобы отправить открытку с 3D-розой и кнопкой «открыть»",
            "input_message_content": {
                "message_text": message_text,
            },
            "reply_markup": {
                "inline_keyboard": [
                    [
                        {
                            "text": "открыть",
                            "url": direct_url,
                        }
                    ]
                ]
            },
        }
    ]

    tg_api(
        "answerInlineQuery",
        {
            "inline_query_id": query_id,
            "results": results,
            "cache_time": 1,
            "is_personal": True,
        },
    )


def main() -> None:
    if not BOT_TOKEN or not WEBAPP_URL:
        print("Ошибка: задайте переменные окружения BOT_TOKEN и WEBAPP_URL.")
        print("Пример (PowerShell):")
        print('  $env:BOT_TOKEN="123456:ABC..."')
        print('  $env:WEBAPP_URL="https://your-rose-app.vercel.app"')
        print('  $env:APP_SHORT_NAME="rose"')
        print("  python bot.py")
        sys.exit(1)

    me = tg_api("getMe")
    bot_username = me["username"]
    print(f"Бот @{bot_username} запущен! WebApp: {WEBAPP_URL}")
    print(f"Инлайн-ссылка Mini App: https://t.me/{bot_username}/{APP_SHORT_NAME}")

    offset = 0
    while True:
        try:
            updates = tg_api(
                "getUpdates",
                {
                    "offset": offset,
                    "timeout": 30,
                    "allowed_updates": ["message", "inline_query"],
                },
            )
            for upd in updates:
                offset = upd["update_id"] + 1
                if "message" in upd:
                    handle_message(upd["message"])
                elif "inline_query" in upd:
                    handle_inline_query(upd["inline_query"], bot_username)
        except KeyboardInterrupt:
            print("\nОстановка бота.")
            break
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")
            print(f"HTTP ошибка Telegram API ({e.code}): {err_body}")
            time.sleep(3)
        except Exception as e:
            print(f"Ошибка соединения: {e}")
            time.sleep(3)


if __name__ == "__main__":
    main()

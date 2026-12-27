import ollama  # type: ignore

from core.config import settings

client = ollama.Client(
    host=settings.ollama_host,
    headers=settings.ollama_request_headers,
    trust_env=False,
)

messages = [
    {
        "role": "system",
        "content": settings.default_system_prompt,
    }
]

while True:
    user_input = input("\nYou: ")

    if user_input.lower() == "exit":
        print("Hava: Goodbye!")
        break

    messages.append({
        "role": "user",
        "content": user_input
    })

    try:
        response = client.chat(
            model=settings.ollama_model,
            messages=messages,
            stream=True,
            options={"temperature": 0.7}
        )

        assistant_reply = ""

        print("Hava: ", end="", flush=True)

        for chunk in response:
            text = chunk["message"]["content"]
            print(text, end="", flush=True)
            assistant_reply += text

        print()

        messages.append({
            "role": "assistant",
            "content": assistant_reply
        })

        messages = [messages[0]] + messages[-10:]

    except ollama.ResponseError as e:
        print(f"\nModel Error: {e}")

    except Exception as e:
        print(f"\nSomething went wrong: {e}")

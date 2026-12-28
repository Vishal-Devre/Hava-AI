from groq import Groq

from core.config import settings

if not settings.groq_api_key:
    raise RuntimeError("GROQ_API_KEY must be set before starting the Groq chat client.")

client = Groq(api_key=settings.groq_api_key)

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
        response = client.chat.completions.create(
            model=settings.groq_model,
            messages=messages,
            stream=True,
            temperature=0.7,
        )

        assistant_reply = ""

        print("Hava: ", end="", flush=True)

        for chunk in response:
            text = chunk.choices[0].delta.content or "" if chunk.choices else ""
            print(text, end="", flush=True)
            assistant_reply += text

        print()

        messages.append({
            "role": "assistant",
            "content": assistant_reply
        })

        messages = [messages[0]] + messages[-10:]

    except Exception:
        print("\nGroq Error: Could not complete the request. Check the server-side configuration.")

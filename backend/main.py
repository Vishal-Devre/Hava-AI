import ollama  # type: ignore

messages = [
    {
        "role": "system",
        "content": "You are Hava, a friendly assistant. Answer in simple English."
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
        response = ollama.chat(
            model="llama3.2",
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
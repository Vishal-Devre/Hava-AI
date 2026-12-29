<p align="center"><img src="assets/hero.svg" alt="HAVA AI: a personal AI workspace" width="100%"></p>
<p align="center">A unified AI workspace for persistent conversations, personalized memory and document-grounded intelligence.</p>

## <img src="assets/i-overview.svg" width="28" align="top" alt=""> Overview

HAVA AI is a full-stack conversational AI platform that delivers persistent interactions, personalized context and document-grounded intelligence in one workspace.

It combines conversational processing, user-isolated memory and Retrieval-Augmented Generation (RAG), so answers can draw on your conversation history and uploaded documents. Instead of treating each chat as isolated, HAVA AI keeps knowledge, context and conversations connected.

## <img src="assets/i-capabilities.svg" width="28" align="top" alt=""> System capabilities

<p align="center"><img src="assets/capabilities.svg" alt="System capabilities" width="100%"></p>
<details>
<summary>Text version</summary>

| Domain                | Capabilities                                                             |
| :-------------------- | :----------------------------------------------------------------------- |
| Conversational AI     | Streaming responses, persistent sessions, contextual conversations       |
| Personal memory       | User-isolated memory, context persistence, contextual retrieval          |
| Document intelligence | PDF ingestion, document processing, semantic indexing                    |
| Retrieval system      | Embedding generation, vector similarity search, relevant chunk retrieval |
| Authentication        | Google OAuth, session management, token verification                     |
| Data management       | Persistent conversations, message relationships, document ownership      |
| Interface             | Responsive workspace, conversation management, adaptive themes           |

</details>

## <img src="assets/i-stack.svg" width="28" align="top" alt=""> Technology stack

<p align="center"><img src="assets/stack.svg" alt="Technology stack" width="100%"></p>
<details>
<summary>Text version</summary>

| Layer               | Technology                           |
| :------------------ | :----------------------------------- |
| Frontend            | React, Vite, TypeScript              |
| Backend             | Python, FastAPI                      |
| Database            | PostgreSQL, pgvector                 |
| Authentication      | Supabase Auth, Google OAuth          |
| Database access     | Supabase Client, Row Level Security  |
| Document storage    | Private Supabase Storage             |
| Document processing | PDF processing, semantic chunking    |
| Retrieval           | Retrieval-Augmented Generation (RAG) |
| AI integration      | Groq API                             |
| Communication       | REST API, streaming HTTP responses   |
| Styling             | Modular CSS                          |
| Deployment          | Vercel                               |

</details>

## <img src="assets/i-architecture.svg" width="28" align="top" alt=""> System architecture

A decoupled full-stack design: frontend, backend, authentication, database and AI inference talk through clearly defined interfaces.

<p align="center"><img src="assets/architecture.svg" alt="System architecture diagram" width="100%"></p>

## <img src="assets/i-rag.svg" width="28" align="top" alt=""> Retrieval-Augmented Generation

Rather than relying only on what the LLM already knows, HAVA AI turns uploaded PDFs into searchable semantic representations. For a document question, it retrieves the relevant passages and gives them to the model as context.

### Document ingestion

<p align="center"><img src="assets/ingestion.svg" alt="Upload, private storage, parse, extract, chunk, embed, index, ready" width="100%"></p>

### Document retrieval

<p align="center"><img src="assets/retrieval.svg" alt="Question, process, embed, similarity search, chunks, augmented prompt, Groq, streamed answer" width="100%"></p>

## <img src="assets/i-memory.svg" width="28" align="top" alt=""> Personal memory

Conversation data and user-specific context persist across interactions, and each authenticated user works in an isolated data environment.

| Component                    | Role                                          |
| :--------------------------- | :-------------------------------------------- |
| **User authentication**      | Identifies users through Supabase Auth        |
| **Conversation persistence** | Stores conversations and their messages       |
| **User isolation**           | Links every conversation record to its owner  |
| **Context retrieval**        | Finds relevant past conversation information  |
| **Access control**           | Row Level Security blocks unauthorized access |

## <img src="assets/i-security.svg" width="28" align="top" alt=""> Security

| Component             | Mechanism                     |
| :-------------------- | :---------------------------- |
| Authentication        | Supabase Auth                 |
| Google login          | Google OAuth                  |
| API authorization     | JWT verification              |
| Database protection   | PostgreSQL Row Level Security |
| Document access       | Private Supabase Storage      |
| User data isolation   | User ownership validation     |
| Backend configuration | Environment variables         |

## <img src="assets/i-vision.svg" width="28" align="top" alt=""> Project vision

HAVA AI aims to become a personal AI workspace where conversations, documents and contextual knowledge work as one connected system: an assistant that understands your context, retrieves what matters and stays useful across sessions.

---

<p align="center"><strong>HAVA AI</strong><br><i>Your conversations. Your knowledge. Your AI.</i><br><br>Built with curiosity and engineering.</p>

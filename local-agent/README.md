# Trade Automation Local Agent (hosted dashboard + local agent)

The dashboard stays on Vercel. This small Python agent runs on the automation laptop,
picks up **Run / Stop / Unlock** requests from signed-in users on the website, and runs the
existing `Zep_Automation_Script_File` and `Swiggy_Automation_Script_File` scripts **locally**.
The browser, the Outlook session and the downloads stay on the laptop.

```
 User's browser ──► Vercel website ──► Postgres (jobs + logs) ◄── polls ── Local Agent (laptop)
                        ▲                                                     │ runs main.py
                        └──────────── live console (SSE) ◄──── logs ──────────┘
```

- The agent makes **outbound HTTPS calls only**. No ports are opened, and no router or tunnel setup is needed.
- The agent authenticates with a shared secret (`AGENT_TOKEN`).
- Website users must be signed in, and must be on `AUTOMATION_ALLOWED_EMAILS` if you set it.
- The agent only ever runs `main.py` with `--force`, `--all` or `--account <email/row>`.
  Anything else is refused, even if the website were compromised.
- The laptop must be on and online, and the agent must be running. If it isn't, the website shows **Agent Offline** and refuses the run.

## One-time setup

### 1. Database tables (once)
From the project root, with `DATABASE_URL` pointing at the same database Vercel uses:
```bash
npx prisma db push
```
This only **adds** four tables: `AutomationJob`, `AutomationLog`, `AgentCommand`, and `AgentHeartbeat`.

### 2. Vercel environment variables
In Vercel → Project → Settings → Environment Variables, add:

| Name | Value |
|---|---|
| `AGENT_TOKEN` | Same value as `AGENT_TOKEN` in your local `.env` (a long random string) |
| `AUTOMATION_ALLOWED_EMAILS` | e.g. `trade@milkymist.com,colleague@milkymist.com`. Recommended, because signup is open. |

Then redeploy. On Vercel the website switches to agent mode automatically.

### 3. Agent config on the laptop
Edit `local-agent/agent_config.json`. It was created from `agent_config.example.json`.
- `server_url`: your Vercel URL, e.g. `https://your-app.vercel.app`
- `agent_token`: must equal the Vercel `AGENT_TOKEN`

Test it:
```bat
C:\Users\Vasanth\AppData\Local\Programs\Python\Python313\python.exe agent.py --check
```
All lines should say `[PASS]`.

### 4. Start the agent
- Double-click **`Start_Agent.bat`**. Keep the window open (minimising is fine). It restarts itself if it crashes.
- Optional: run **`Install_Autostart.bat`** once so the agent starts at every Windows login.

Open the website → **Automation Hub**. The header shows **💻 Agent Online (your-laptop)**.

## Day to day
- **Run / Stop / Unlock / Diagnostics / saved logs** in the Automation Hub all work as before;
  they are now carried out on the laptop.
- The agent's own log is at `local-agent/logs/agent.log`.
- Running `npm run dev` on the laptop still works the old way, with the Next.js server spawning
  the scripts directly. Set `AUTOMATION_MODE=agent` in `.env` to test agent mode locally.

## Troubleshooting   
| Symptom | Fix |
|---|---|
| Website shows **Agent Offline** | Is `Start_Agent.bat` running? Is the laptop online? Check `logs/agent.log`. |
| `HTTP 401` in the agent window | `agent_token` doesn't match Vercel `AGENT_TOKEN`, or you didn't redeploy after setting it. |
| `Another copy of the Local Agent is already running` | Close the other agent window. Only one agent may run. |
| A job stays QUEUED, then gets cancelled | The agent was offline when it was clicked. Queued jobs expire after 10 minutes. |
| `Your account is not authorised` | Add the user's email to `AUTOMATION_ALLOWED_EMAILS` on Vercel. |

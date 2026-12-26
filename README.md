# FairShift

**An AI agent that repairs a judging schedule when judges drop out, so every team still gets a fair review.**

Built for AI Agent Hackathon 2026 by Cosmicraft Labs.

- Live demo: _add link_
- Video: _add link_

## The problem

Halfway through a project exhibition, three judges leave and a fourth realises they mentored one of the teams. The organiser hears about it through scattered messages. They have minutes to work out who is really gone, which teams lost a review, who can step in, and how to change the plan without touching finished reviews or giving a team a judge they know.

Tools that assign judges work well before an event. FairShift is for the moment the plan breaks.

## What the agent does

1. Reads the messages and records who left and who has a conflict. When "Priya has left" could mean two people, it asks.
2. Tries swaps at the same time first. If that is impossible, it searches for the smallest wider reshuffle.
3. If the repaired day would have no slack, it asks a reserve judge to join on their own screen. If they decline, it asks the next one and plans again.
4. Shows the plan as moved cards on the board. **Nothing changes until the organiser approves.**
5. Reads the saved schedule back, checks every rule again, and tells each affected judge.

If news arrives while a plan is waiting, the agent takes the plan back and starts again from the new facts. If too few judges remain, it proves the shortfall and offers a later finish instead of quietly dropping a review.

## Why it needs both an agent and a solver

| Part | Job |
| --- | --- |
| Language model | Understands messy messages, asks when unsure, chooses the next tool, reacts to refusals and failures |
| Solver (HiGHS) | Finds a valid schedule that moves as little as possible, or proves there is none |
| Independent checker | Tests every plan against the rules without sharing code with the solver |
| Organiser | The only one who can approve. The agent has no tool for it |

## Rules a plan must keep

- Three reviews per team, each from a different judge
- One team per judge and one judge per team in each slot
- Finished reviews never change
- No judge who has left, has not arrived, or has a declared conflict

FairShift checks coverage, availability and declared conflicts. It cannot tell whether a judge scores impartially.

## Run it

Needs Node.js 20.9 or later.

```
npm install
npm run dev
```

Open http://localhost:3000. With no settings, it runs in **rehearsal mode**: fixed rules pick each step instead of an AI model, and the screen says so. The tools, solver, checks and approvals are the same.

To connect a model, copy `.env.example` to `.env.local` and fill in `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL`. Any provider with an OpenAI-compatible chat completions API and tool calling should work.

```
npm test
npm run typecheck
```

## Deploy

1. Create a Supabase project and run `supabase/schema.sql` in its SQL editor.
2. Import this repository into Vercel.
3. Set `SUPABASE_URL`, `SUPABASE_SECRET_KEY` and the three `LLM_` variables.

The secret key stays on the server. The table has row level security on and no policies, so the browser cannot reach it.

## How it is built

- Next.js and TypeScript in one app, with Motion for the board
- `src/lib/solver.ts` builds and solves the schedule, `src/lib/check.ts` checks it
- `src/lib/agent/` holds the tools, the model call, the rehearsal rules and the step loop
- Each request moves the agent by one decision and saves it, so a run survives a reload. A lease stops two screens from driving it at once
- Every save compares versions, so simultaneous changes are never silently lost

## Limits

- People, teams and messages are fictional. Notices and requests appear on in-app judge screens, not by SMS or email
- There are no accounts. Anyone with an event link can act in that demo event, and judge links contain the event id
- Rehearsal mode understands only simple wording
- Reserve judges are assumed to be free until the end once they accept

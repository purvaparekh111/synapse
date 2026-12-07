# Synapse · AI Agent Playground

**See what an AI workflow does, one step at a time.** Synapse shows how a question moves through document retrieval, tool execution, and a final answer. Each step leaves a trace you can inspect to see what ran, what failed, and what retried.

[Try the live demo](https://purvaa-parekh-ai-engineer.jammytrillium4.chatgpt.site/synapse.html) and run the sample question. Then step through the same workflow with failure injection enabled to watch a tool fail and recover.

## How it works

The runner validates the workflow graph before executing it. You can pause and resume, inspect trace history, and import a workflow as JSON. The demo uses deterministic retrieval and citation tools.

## Run locally

Use Node 24 for tests. Serve the frontend with Python or another static server.

```sh
python3 -m http.server 8000 --directory dist
node --test
```

Run the sample question with failure injection to observe retry and recovery in the trace. Use an unsupported question to check abstention.

# Synapse · AI Agent Playground

The visual workflow runner uses a validated DAG, deterministic retrieval and citation tools, pause and step controls, failure injection, and trace history. Use the built-in question to follow the sample workflow, then change the graph by importing valid workflow JSON.

[Live application](https://purvaa-parekh-ai-engineer.jammytrillium4.chatgpt.site/synapse.html)

## Run locally

Use Node 24 for tests. Serve the frontend with Python or another static server.

```sh
python3 -m http.server 8000 --directory dist
node --test
```

Run the sample question with failure injection to observe retry and recovery in the trace. Use an unsupported question to check abstention.

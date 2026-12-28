# Panga assistant: plan to production (28 December 2026)

## What is wrong

I ran sample replies through the app's own reply reader. The model itself was not run.

| Reply from the model | What the user sees | Action done |
|---|---|---|
| Bare JSON tool call | The raw JSON | No |
| Bare call: `[create_task(title="Call mum")]` | The raw text | No |
| JSON answer: `{"response":"Hello!"}` | The raw JSON | No |
| Cut-off `<tool_call>{...` | The raw text | No |
| `ACTION:{...}` | Nothing raw | Yes |

Other causes found in the code:

- The reply is shown on screen while it is still being written, before it is checked.
- The model library is told to remove "special tokens". This may strip the markers that identify a tool call, leaving bare code. To be confirmed on a phone.
- Replies are capped at 256 tokens, so a long call can be cut off.
- The local model is offered at most 8 of the app's 85 tools, picked by keywords.
- OpenRouter replies go through a different reader that only accepts `ACTION:`, `READ:` or `UI:`, so the same leak can happen there.

## A limit to plan around

A model of 350 to 600 million parameters can handle short, clear commands. It cannot be trusted to work out any request across 85 tools. A professional result comes from the app doing most of the work: rules for common commands, a small choice for the model, checks on every reply, and an approval card before anything changes. Longer requests suit the online model.

## Stages

Each stage is delivered as one `.md` file of changes. Do them in order.

### Stage 0: apply the last changes

- Apply `panga-changes.md` and push to GitHub. Your CI then runs the tests and build, which I could not run.
- **Done when:** CI passes and the model loads on your phone.

### Stage 1: users never see code

- One final filter for both local and online replies: run every tool call it recognises, and hide every one it cannot.
- Read bare JSON and bare calls, and unwrap `{"response": ...}`.
- Hold back anything that looks like code while the reply is being written.
- Keep the tool markers so calls can be recognised.
- If nothing usable remains, say so in plain words and offer to retry.
- JSON you actually ask for still shows.
- **Done when:** every row in the table above has a test and shows no raw code.

### Stage 2: common commands work every time

- Handle add task, add note, set reminder, add to list, save link, search and open a screen with rules, without the model.
- Separate chatting from commands, so "hello" is not answered with a tool call.
- Shorten the model's instructions and raise the reply limit.
- **Done when:** 30 everyday phrases, including Kiswahili ones you choose, give the right result on your phone.

### Stage 3: read, write and open everything

- List every screen and button action, and mark which have a tool.
- Add the missing ones. From the tool names, Media, People, Track record, Daily insights, Wheel Typer and Downloads have no dedicated tools.
- The assistant calls named app actions. It does not tap the screen, so it cannot press the wrong button.
- Deleting and clearing always ask first.
- **Done when:** each action in the list has a test, or is marked as deliberately off limits (sign out, API keys, payments).

### Stage 4: release check

- Test on your phone in airplane mode: first load, short and long prompts, Stop, low memory, app restart.
- Label offline AI "Beta" until the Stage 2 phrases pass.
- **Done when:** no raw code, no crash, and no change made without approval.

## Start here

Approve **Stage 1**. It fixes what you are seeing now and protects users whichever model they use.

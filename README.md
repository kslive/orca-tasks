![Tasks for Orca. A compact sidebar with two chats awaiting input and three running tasks.](assets/cover.png)

# Tasks for Orca

**See chats and agent sessions from all Macs connected to Orca on one board.** Find the next conversation that needs you. As work progresses, cards move from one column to the next.

[Install](#install) · [Board controls](#board-controls) · [All Macs](#one-board-across-macs) · [Pairing guide](SETUP-OTHER-MACS.md) · [Access and storage](#access-and-storage)

## One board across Macs

Choose **Все Маки** to see local and remote chats side by side, or filter by Mac. A laptop icon and a name identify each remote card. Open the map designer’s question on one Mac while another Mac generates your photo thumbnails.

[Set up each Mac that shares a full board](SETUP-OTHER-MACS.md). The viewing Mac can use a standard GitHub install. Each sharing Mac needs a paired Orca connection and the Tasks worker loaded from a development folder. Without that worker, Orca can still show open chats when available.

![One board with sample chats from paired Macs grouped by input, running work, review and completion.](assets/detail.png)

| Lane | What belongs here |
| --- | --- |
| **Ждут ответа** · Needs input | A decision, permission or reply is pending. |
| **Идут** · Running | An agent or a nested task is working. |
| **Проверить** · Review | A turn finished unread or ended with an error. |
| **Готово** · Done | Read results within the selected time window. |
| **Архив** · Archive | Closed chats and earlier sessions, when enabled. |

## Install

Use **Orca 1.4.291 or later** on macOS with the Orca CLI on your path. The board controls are in Russian. The screenshots use fictional projects and conversations.

Copy the repository’s clone URL from **Code** on GitHub. Run the first line, paste the URL at the prompt, then run the second line.

```sh
printf 'Git URL  ' && read -r repo
orca plugin install "$repo" --ref v1.0.1 --json
```

Review the publisher and access in Orca’s response. If you accept them, run the approval command it prints. Private repositories require Git access on the Mac running Orca. Keep credentials out of the URL.

Open **Задачи** in the sidebar or click its status bar counter. A new board prioritizes chats waiting for your input.

## Board controls

- **Focus the list.** Filter by agent or workspace, or search for a title. The status bar counts reflect those filters.
- **Fit the window.** Collapse a lane to a strip. Narrow panels switch to tabs. Under **Вид**, choose the card density, fields and time window for completed work.
- **Inspect a task.** Open the conversation, review a request, rename the chat or mark it read. The available actions depend on the chat and its host.
- **Handle a group.** Show child tasks inside their parent card. When stopping or archiving a tree, check which descendants the action includes. Stopping requires confirmation.

## Access and storage

Tasks runs a trusted Node worker. It requests workspace read/write, agent read and launch, history read, plus its own settings and storage. It combines Orca events, CLI and runtime calls with read-only queries of local session and journal databases. Cards can include prompts, replies, paths and model usage. Actions you take on a card can change actual sessions.

Connected Macs can supply open chats or a full task snapshot. If a host disconnects, the panel marks its last snapshot as offline. [Set up a paired Mac](SETUP-OTHER-MACS.md) to include its history and subtasks.

[Development and updates](DEVELOPMENT.md) · [Manifest](orca-plugin.json) · [MIT license](LICENSE)

Adapted from the Tasks board in Better Paseo by ABorakati. Includes [Geist](licenses/Geist.txt) and [Lucide](licenses/Lucide.txt).

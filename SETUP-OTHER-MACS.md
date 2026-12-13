# Tasks on paired Macs

Open chats may appear as soon as Orca connects to another Mac. For history, subtasks and the full board, provision the remote worker below.

## On the Mac sharing its data

1. Connect the two installations using Orca’s remote server settings. Keep the pairing link private. Confirm the connection with `orca environment list --json`.
2. Clone this repository on the sharing Mac. Use a clean, reviewed checkout at the same release as the viewing Mac.
3. In the checkout, run the following commands.

```sh
git switch --detach v1.0.0
orca plugin validate . --json
orca plugin dev load "$PWD" --json
```

Review the access request and use Orca’s exact approval command if you accept it. The remote plugin key should be `local.tasks`. Keep the folder in place. Orca can run later changes to an approved development folder, so restrict write access and review updates before changing the checkout.

## On the viewing Mac

Open **Задачи** and check the host label. The viewing Mac can use a normal Git installation. The sharing Mac needs a development folder because Orca’s `plugin dev request` accepts only development workers.

A limited view means the remote worker did not return a full board. An offline label means the last snapshot may be stale.

For two-way sharing, follow the sharing instructions on each Mac. Avoid running multiple copies on one host. To stop sharing through this worker, use `orca plugin dev unload local.tasks --json` on the sharing Mac.

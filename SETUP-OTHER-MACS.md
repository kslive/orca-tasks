**English** · [Russian](SETUP-OTHER-MACS.ru.md)

# Tasks on paired Macs

Tasks combines the chats on this Mac with the boards of all paired Macs inside Orca. Repeat the sharing setup on every Mac whose history and subtasks you want to see.

The viewing panel uses its own language preference. Chat content and Mac names keep their original spelling.

## On the Mac sharing its data

1. Connect this Mac to the viewing Mac in Orca’s remote server settings. Keep the pairing link private. Confirm the connection with `orca environment list --json`.
2. Clone this repository on the sharing Mac and review the release you plan to use.
3. In the checkout, run the following commands. Use a separate, clean folder with no edits.

```sh
git switch --detach v1.1.0
orca plugin validate . --json
orca plugin dev load "$PWD" --json
```

Review the access request and use Orca’s exact approval command if you accept it. Check the result with `orca plugin list --json`. The remote plugin key should be `local.tasks`. Keep the folder in place. Orca can run later changes to an approved development folder, so restrict write access and review updates before changing the checkout.

## On the viewing Mac

Open **Tasks → All Macs** and check the host label. The viewing Mac can use a normal Git installation. The sharing Mac needs a development folder because Orca’s `plugin dev request` accepts only development workers.

A limited view means the remote worker did not return a full board. An offline label means the last snapshot may be stale.

For two-way sharing, follow the sharing instructions on each Mac. Avoid running multiple copies on one host. To stop sharing through this worker, use `orca plugin dev unload local.tasks --json` on the sharing Mac.

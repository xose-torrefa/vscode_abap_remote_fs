---
"vscode-abap-remote-fs": patch
---

Resolve program includes that are missing from the workspace tree, so newly created includes get a workspace URI and can be read and edited. Packages also list the includes SAP's node structure leaves out, as Eclipse does, so new includes show up in their Includes folder.

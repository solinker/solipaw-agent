---
name: forms
description: Identify and update non-sensitive form controls.
---

Match each field to its label and form. Send exactly one tool call per response, even for independent fields. Wait for its returned observation before filling the next field. Use exact visible option labels. Check validation and suggestions after input. Field values are hidden from snapshots, search and extraction. Do not look for or retype hidden values. After a successful fill, continue to the next requested step unless validation fails. Never infer permission to submit.

# Stage 1 iPhone release check

Run this rehearsal with invented contacts and a practice log. Record the iPhone model, iOS version, date, and commit tested. Keep any existing family log backed up before testing import.

| On the iPhone | What to check |
| --- | --- |
| Open the deployed /toco/ address in Safari. Tap Share, Add to Home Screen, then Add. Launch the icon. | The plum T icon opens the standalone app. In Safari the welcome screen explains installation. |
| Finish setup in the installed app. Enter sample names, the due date, and the practice contact numbers. | Verify the date, rule and contacts in Settings. Check the storage result. |
| Open the app online once, then turn on airplane mode and disable Wi-Fi. Close and reopen the app. | The app opens offline. Start and stop a contraction. History contains the recorded times. |
| Start a contraction. Lock the phone for 30 seconds and unlock it. Kill the app and reopen it. | Elapsed time includes the locked and closed time. Stop once. Verify one completed entry. |
| Keep a practice contraction running to 2:00. Try each response in separate runs. | The app asks if it is still running. Confirmation brings the call action forward. Editing the end fixes a forgotten stop. |
| Start and undo, then edit and delete a separate practice entry. | Check History and the status after each action. |
| Log clear waters, then edit the color to green. Log an emergency symptom in a separate practice run. | Check the hospital call prompt, the go-in message and the emergency number. |
| Open both call cards using practice numbers. | Verify names, gestational age, timing and the number in the iPhone dial confirmation. Cancel the practice calls. |
| Export a CSV in Settings and save it to Files. Import it and inspect the confirmation before replacing the practice log. | Check contacts, rule, event details, start/end times and any open contraction after import. |
| While the app is open, make a newer test build available at the same address. Return to the app. | Settings shows Update ready. Update is disabled while timing. Stop, tap Update, and verify all saved entries. |
| Try light mode, dark mode, enlarged text and VoiceOver. | Start, Stop and call controls remain readable and operable. If wake lock fails, the Auto-Lock hint appears. |

The automated WebKit project emulates an iPhone. Mark these checks complete only after trying them on the family's physical phone.

## Stage 2 iPhone and second-phone rehearsal

Use invented contacts and a practice log on a build with the relay URL. Record device and browser versions, commit, timestamps and any failed step. See [family sharing](live-sharing-setup.md).

| Action | Expected result |
| --- | --- |
| Record a few contractions, an event and a note without sharing. Tap Chart. | The three rows cover one hour and the running contraction ends at the present time. Each box is one minute. Change bold lines to every 4, 5 and 6 minutes and confirm the call rule stays the same. |
| On Share, tap "Let Maya follow", read the consent sentence and tap Share. Send the link to a second phone. | The second phone shows "Live. Updated ... ago." and the same times, event and pattern. The page has no edit or share controls. |
| Open the same follow link in Safari on a phone that has opened Toco before. | It shows "Live. Updated ... ago.", not a snapshot. |
| Time another contraction on the family phone. | The second phone shows the start and the stop within a few seconds. |
| Turn off connectivity on the family phone, make edits, then reconnect. | Share says changes are saved and will send. After reconnecting the second phone shows the edits, with one row per contraction and deletions gone. |
| Leave the family phone untouched and locked for 10 minutes. | The second phone says when it last heard from the family phone and prefixes the headline with "As of". |
| Turn off connectivity on the second phone, then reconnect. | It says "You're offline. Showing the log as of ..." and returns to live updates. |
| Check Follow link and Copy link, scan the QR code with a third phone, then tap More options → Stop sharing and confirm. | The QR opens the same follow page. After stopping, both viewers say the family stopped sharing and keep the last log. |
| Share again and log "Left for hospital". | Home says sharing will send a last update. Viewers say "Left for the hospital at ..." and stop updating. |
| Send a picture of tonight over WhatsApp and Messages. Open it at full size. | Check the status, event times, last-hour numbers, rows and last ten entries. Paste the copied report text if the messaging app drops it. |
| Under "No signal? Send a snapshot", send a snapshot by SMS. | The snapshot opens without the relay and says who sent it and when. |
| Try the breathing pacer and switch it off in Settings while timing. | The displayed counts follow the guidance. Elapsed time continues with the pacer disabled. |
| In Settings, tap Start a new labor, save the CSV, then clear. | The log is empty, contacts remain, and any shared link stops updating. |

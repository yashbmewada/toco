# Let your doula follow Toco

Your phone saves each entry → your private Google Sheet receives the log → your doula's read-only page checks every 5 seconds.

Use the installed app on your iPhone and a computer signed in to your own Google account. Practice with fictional details first.

1. In Toco, choose **Settings → Set up live sharing**. You can also do this during setup. Keep this screen open. The phone generates a read key and a write key.
2. On the computer, create a new private Google Sheet. Choose **Extensions → Apps Script**. Replace the starter code with the contents of [Code.gs](../apps-script/Code.gs). Save. Select the function named **setup** and click **Run**. Review and authorize access to your spreadsheet. A tab called Toco should appear.
3. Open **Project Settings → Script Properties**. Add READ_KEY and WRITE_KEY exactly as shown on the phone, one property for each. Save. Keep the write key private. Anyone with the read link can see the first name, due date, rule, timing, ratings, events and notes.
4. Choose **Deploy → New deployment → Web app**. Execute as yourself. Choose **Anyone** for access. Deploy and copy the URL ending in /exec. The script checks the keys on each request. The Sheet itself stays private.
5. Paste that URL into Toco, then save settings or finish setup. Saving sends the existing log. Check for **All changes sent** in Settings. Toco uses the doula key to read the log back and compares the timestamp, settings, contractions and events before confirming delivery. If sending fails, check the URL, property names, keys and deployment access. Reconnecting or reopening retries pending changes.
6. Choose **Share → Share live link**. Send the link privately to your doula. Check it on another phone. Start and stop a practice contraction. The new row should appear after the next refresh. A timestamp replaces the live label if a refresh fails.
7. To stop sending, choose **Settings → Disconnect on save → Save settings**. To revoke access too, archive the deployment under **Deploy → Manage deployments**. Existing snapshots and downloaded copies remain readable. CSV backups contain the keys. Keep them private and reconnect manually after import.

If you skip setup, Share creates a snapshot frozen at the time you opened Share. Send another snapshot to show later entries.

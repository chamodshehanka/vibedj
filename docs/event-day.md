# Event day: running VibeDJ while you are away from the laptop

A checklist for an event where the laptop drives the speakers and the LED wall, and you are somewhere else, such as the registration desk. Everything goes through your Cloud Run service, so the laptop opens no port to the venue.

```
iPad (DJ remote) ─┐                                   ┌─ phones (votes, reactions)
registration desk ┼──▶  Cloud Run (vibedj-crowd)  ◀──┼─ laptop: vibedj + console + stage screen
(API or MCP)      ┘                                   └─ (the laptop connects out; nothing connects in)
```

## The week before

1. **Deploy the service** with the check-in keys and the long timeout (see the README's Cloud Run section):

   ```bash
   export VIBEDJ_CROWD_KEY=$(openssl rand -hex 24)
   DESK1=$(openssl rand -hex 24) DESK2=$(openssl rand -hex 24)
   gcloud run deploy vibedj-crowd --source . --region asia-south1 --allow-unauthenticated \
     --min-instances 1 --max-instances 1 --concurrency 1000 --cpu 1 --memory 256Mi --timeout 3600 \
     --set-env-vars CROWD_KEY=$VIBEDJ_CROWD_KEY,CHECKIN_KEYS=desk1:$DESK1,desk2:$DESK2
   vibedj config set crowdCloud https://YOUR-SERVICE.run.app
   ```

   Keep the keys in your password manager. Give each desk only its own key.

2. **Give the registration team the check-in call**, or the MCP command for their agent:

   ```bash
   curl https://YOUR-SERVICE.run.app/api/checkin -H "Authorization: Bearer $DESK1" \
     -H "content-type: application/json" -d '{"name": "Nimal Perera", "ticket": "T-1042"}'
   claude mcp add --transport http devfest-checkin https://YOUR-SERVICE.run.app/mcp --header "Authorization: Bearer $DESK1"
   ```

   Send the name as the person would like it shown, and the ticket id so a second scan doesn't count twice. Ask them to try it once; then undo it with `/api/checkin/undo` and `{"ticket": "..."}`.

3. **Rehearse the set** on the laptop: `vibedj set check <set>`, then `vibedj set rehearse <set>`.

4. **Pair the iPad**: start VibeDJ with `--dj-remote`, open **DJ remote** in the settings drawer and scan the code. Add the page to the iPad's home screen. The code stays the same across restarts, so this is done once.

## At the venue, before doors open

1. Connect the laptop to the venue network, and keep a **phone hotspot** ready as a second uplink. If the venue network drops, switch the laptop to the hotspot: the console, the stage screen and the audio keep running on the laptop, and the links to the service come back by themselves within a few seconds.

2. **Start Chrome so a remote "Carry on" can start the audio** without anyone clicking on the laptop:

   ```bash
   # macOS
   open -na "Google Chrome" --args --autoplay-policy=no-user-gesture-required --user-data-dir="$HOME/.vibedj-chrome"
   ```

   Use a profile of its own, with no other tabs. Turn off sleep and the screen saver (`caffeinate -dis` in a terminal on macOS).

3. **Start VibeDJ in a loop**, so it comes back by itself if it ever stops:

   ```bash
   while true; do vibedj --crowd --dj-remote --checkin --no-open; echo "VibeDJ stopped, restarting"; sleep 2; done
   ```

   Open the console (`http://localhost:4242/app/`) in that Chrome, and the stage screen (`http://localhost:4242/stage/`) in a window on the LED wall. Keep the console's tab open; it holds the decks and the audio.

4. On the stage screen, turn on the check-in wall: **Stage** card, **Show beside the visuals**, pick the side and width that suit the wall. Check that the visuals are not stretched.

5. From the iPad, on mobile data and not the venue Wi-Fi: check that it says **Live**, move the crossfader and see the console follow, load a song, open and close a vote, and post a test check-in. **Hide** the test name in the Check-ins tab.

## During the event

- The iPad's header says **Live** with the time of the last round trip. **Laptop quiet** means the service is reachable but the console is not reporting: the console's tab was closed, or the laptop lost its uplink. **Reconnecting** means the iPad lost its own network.
- If VibeDJ restarts, the iPad reconnects by itself with the same code. In the console, or from the iPad's Autopilot tab, **Carry on** picks the set up at the same song and place.
- A wrong or unwanted name on the wall: **Hide** it in the DJ remote's Check-ins tab. The person still counts.
- If the iPad is lost or someone photographed its code: on the laptop, **DJ remote**, then **Make a new code**. The old code stops working at once.
- Every press from the iPad, every rescue and every speech is in `~/.config/vibedj/logs/<date>.log`. Names are not.

## After the event

```bash
gcloud run services delete vibedj-crowd --region asia-south1
```

This deletes the names, which were only ever held in memory, and the keys stop working. To retire the iPad's code as well, press **Make a new code** once, or delete `~/.config/vibedj/dj-remote.key`.

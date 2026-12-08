-- Claude-Mem.app: the app people drag to Applications from the DMG.
-- First launch: runs `npx claude-mem install --setup browser` in Terminal.
-- Later launches: starts the worker if needed, then opens the local memory feed.

property nodeURL : "https://nodejs.org"

on run
	set shellPath to "export PATH=/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$HOME/.local/bin:$PATH; "

	-- The worker's port: CLAUDE_MEM_WORKER_PORT in ~/.claude-mem/settings.json, else 37700 + (uid % 100).
	set workerPort to do shell script "p=$(/usr/bin/plutil -extract CLAUDE_MEM_WORKER_PORT raw -o - \"$HOME/.claude-mem/settings.json\" 2>/dev/null); [ -n \"$p\" ] && echo \"$p\" || echo $((37700 + $(id -u) % 100))"
	set feedURL to "http://localhost:" & workerPort

	-- Installed already? Make sure the worker runs, then open the memory feed.
	set installed to do shell script "[ -d \"$HOME/.claude-mem\" ] && echo yes || echo no"
	if installed is "yes" then
		if not my workerUp(feedURL) then
			do shell script shellPath & "(npx -y claude-mem@latest start >/dev/null 2>&1 &) ; for i in $(seq 1 30); do curl -s -o /dev/null -m 1 " & feedURL & "/api/health && exit 0; sleep 1; done; exit 0"
		end if
		if my workerUp(feedURL) then
			open location feedURL
			return
		end if
	end if

	-- claude-mem needs Node.js 20 or later.
	set nodeMajor to do shell script shellPath & "node -v 2>/dev/null | sed -E 's/^v([0-9]+).*/\\1/' || true"
	set nodeOK to false
	try
		if (nodeMajor as integer) ≥ 20 then set nodeOK to true
	end try
	if not nodeOK then
		set answer to display dialog "Claude-Mem needs Node.js 20 or later." & return & return & "Install Node.js, then open Claude-Mem again." buttons {"Cancel", "Get Node.js"} default button "Get Node.js" with title "Claude-Mem" with icon caution
		if button returned of answer is "Get Node.js" then open location nodeURL
		return
	end if

	-- Run the installer in Terminal so people can see what it does.
	-- A .command file opened with `open` needs no Automation permission.
	set script_ to "#!/bin/zsh -l" & linefeed & ¬
		"clear" & linefeed & ¬
		"echo 'Installing Claude-Mem…'" & linefeed & ¬
		"echo" & linefeed & ¬
		"npx -y claude-mem@latest install --setup browser" & linefeed & ¬
		"echo" & linefeed & ¬
		"echo 'You can close this window. Open Claude-Mem again any time to see your memory feed.'" & linefeed
	set cmdFile to do shell script "f=$(mktemp -t claude-mem-install).command; echo " & quoted form of script_ & " > \"$f\"; chmod +x \"$f\"; echo \"$f\""
	do shell script "open -a Terminal " & quoted form of cmdFile
end run

on workerUp(feedURL)
	set code to do shell script "curl -s -o /dev/null -m 2 -w '%{http_code}' " & feedURL & " || true"
	return code starts with "2" or code starts with "3"
end workerUp

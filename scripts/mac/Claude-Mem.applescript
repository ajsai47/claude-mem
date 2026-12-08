-- Claude-Mem.app: the app people drag to Applications from the DMG.
-- First launch: runs `npx claude-mem install --setup browser` in Terminal.
-- Later launches (memory already installed and the worker running): opens the local dashboard.

property dashboardURL : "http://localhost:37777"
property nodeURL : "https://nodejs.org"

on run
	set shellPath to "export PATH=/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$HOME/.local/bin:$PATH; "

	-- Already installed and running? Open the dashboard instead of reinstalling.
	set workerUp to do shell script shellPath & "[ -d \"$HOME/.claude-mem\" ] && curl -s -o /dev/null -m 2 -w '%{http_code}' " & dashboardURL & " | grep -q '^[23]' && echo yes || echo no"
	if workerUp is "yes" then
		open location dashboardURL
		return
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
		"echo 'You can close this window. Open Claude-Mem again any time to reach your memory.'" & linefeed
	set cmdFile to do shell script "f=$(mktemp -t claude-mem-install).command; echo " & quoted form of script_ & " > \"$f\"; chmod +x \"$f\"; echo \"$f\""
	do shell script "open -a Terminal " & quoted form of cmdFile
end run

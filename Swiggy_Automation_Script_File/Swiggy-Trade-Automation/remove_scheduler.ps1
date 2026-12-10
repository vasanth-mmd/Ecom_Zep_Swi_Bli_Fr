$TaskName = "Direct-Trade-Automation"

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue

if ($existing) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host ""
    Write-Host "Removed scheduled task: $TaskName"
    Write-Host "It will no longer auto-run 'main.py --force' every 5 hours."
}
else {
    Write-Host ""
    Write-Host "No scheduled task named '$TaskName' was found. Nothing to remove."
}
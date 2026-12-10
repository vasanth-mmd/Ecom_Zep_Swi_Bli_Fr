"""
create_desktop_shortcut.py
Creates a direct Desktop shortcut to launch the Trade Automation Control Center.
"""

import os
import sys

def create_shortcut():
    desktop = os.path.join(os.environ["USERPROFILE"], "Desktop")
    shortcut_path = os.path.join(desktop, "Trade Automation Hub.lnk")
    target_bat = r"d:\Zep_Swi_Automation_Script_File\Direct-Trade-Automation\Launch_Dashboard.bat"
    working_dir = r"d:\Zep_Swi_Automation_Script_File\Direct-Trade-Automation"

    try:
        import win32com.client
        shell = win32com.client.Dispatch("WScript.Shell")
        shortcut = shell.CreateShortCut(shortcut_path)
        shortcut.TargetPath = target_bat
        shortcut.WorkingDirectory = working_dir
        shortcut.Description = "Zepto & Swiggy One-Click Automation Hub"
        shortcut.IconLocation = "shell32.dll,13"  # Lightning / power icon in Windows shell32
        shortcut.save()
        print(f"[OK] Desktop shortcut successfully created at: {shortcut_path}")
        return True
    except Exception as e:
        print(f"Could not create shortcut: {e}")
        return False

if __name__ == "__main__":
    create_shortcut()

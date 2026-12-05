# -*- mode: python ; coding: utf-8 -*-
# PyInstaller spec for ChargeSpot: two desktop apps in one folder that share their libraries.
#   Build:  pyinstaller packaging/chargespot.spec --noconfirm
#   Output: dist/ChargeSpot/ChargeSpot.exe          (driver app – world map, navigate, reserve)
#           dist/ChargeSpot/ChargeSpot Admin.exe    (admin app – place AC/DC points on the map, manage)
# Both are windowed apps: each opens in its own app window and stops its local server when the
# window is closed (see launcher.py).
import os

ROOT = os.path.abspath(os.path.join(SPECPATH, ".."))
PKG = os.path.join(ROOT, "chargespot")

datas = [
    (os.path.join(PKG, "templates"), "chargespot/templates"),
    (os.path.join(PKG, "static"), "chargespot/static"),
    (os.path.join(PKG, "schema.sql"), "chargespot"),
]
hidden = ["waitress", "chargespot.routes.admin", "chargespot.routes.api", "chargespot.routes.auth",
          "chargespot.routes.driver", "chargespot.services.map_service"]


def analysis(entry):
    return Analysis([os.path.join(SPECPATH, entry)], pathex=[ROOT], binaries=[], datas=datas,
                    hiddenimports=hidden, hookspath=[], runtime_hooks=[],
                    excludes=["pytest", "tkinter", "PyInstaller", "playwright"], noarchive=False)


a_drv = analysis("entry_driver.py")
a_adm = analysis("entry_admin.py")


def app_exe(a, name, icon):
    return EXE(PYZ(a.pure), a.scripts, [], exclude_binaries=True, name=name, debug=False, strip=False,
               upx=False, console=False, icon=os.path.join(SPECPATH, icon))


exe_drv = app_exe(a_drv, "ChargeSpot", "chargespot.ico")
exe_adm = app_exe(a_adm, "ChargeSpot Admin", "chargespot-admin.ico")

coll = COLLECT(exe_drv, a_drv.binaries, a_drv.datas,
               exe_adm, a_adm.binaries, a_adm.datas,
               strip=False, upx=False, name="ChargeSpot")

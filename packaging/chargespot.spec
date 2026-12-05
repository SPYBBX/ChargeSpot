# -*- mode: python ; coding: utf-8 -*-
# PyInstaller spec for ChargeSpot (one-folder build).
#   Build:  pyinstaller packaging/chargespot.spec --noconfirm
#   Output: dist/ChargeSpot/ChargeSpot(.exe)
# Console mode is deliberate: the window shows the URL and closing it stops the local server
# (a windowed build would leave an invisible server running with no obvious way to stop it).
import os

ROOT = os.path.abspath(os.path.join(SPECPATH, ".."))
PKG = os.path.join(ROOT, "chargespot")

datas = [
    (os.path.join(PKG, "templates"), "chargespot/templates"),
    (os.path.join(PKG, "static"), "chargespot/static"),
    (os.path.join(PKG, "schema.sql"), "chargespot"),
]

a = Analysis(
    [os.path.join(ROOT, "launcher.py")],
    pathex=[ROOT],
    binaries=[],
    datas=datas,
    hiddenimports=["waitress", "chargespot.routes.admin", "chargespot.routes.api",
                   "chargespot.routes.auth", "chargespot.routes.driver"],
    hookspath=[],
    runtime_hooks=[],
    excludes=["pytest", "tkinter", "PyInstaller"],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="ChargeSpot",
    debug=False,
    strip=False,
    upx=False,
    console=True,
    icon=os.path.join(SPECPATH, "chargespot.ico"),
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name="ChargeSpot",
)

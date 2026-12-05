"""Entry point of ChargeSpot Admin.exe (administrator app)."""
import sys

import launcher

if __name__ == "__main__":
    sys.exit(launcher.main(["--mode", "admin"] + sys.argv[1:]))

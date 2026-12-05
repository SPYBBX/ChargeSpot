"""Entry point of ChargeSpot.exe (driver app)."""
import sys

import launcher

if __name__ == "__main__":
    sys.exit(launcher.main(["--mode", "driver"] + sys.argv[1:]))

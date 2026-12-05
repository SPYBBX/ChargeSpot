"""Start ChargeSpot:  python run.py   ->  http://127.0.0.1:5000

Options:
  python run.py --port 8000          run on another port
  python run.py --reset              delete the database and re-create it with fresh demo data
  python run.py --restore FILE.db    restore the database from a backup (stop the app first)
"""
import argparse
import os
import sys

from chargespot import create_app, PROJECT_ROOT

DB_PATH = os.path.join(PROJECT_ROOT, "instance", "chargespot.db")


def main():
    parser = argparse.ArgumentParser(description="ChargeSpot – EV Charging Station Management System")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=5000)
    parser.add_argument("--reset", action="store_true", help="re-create the database with demo data")
    parser.add_argument("--restore", metavar="BACKUP", help="restore the database from a backup file and exit")
    parser.add_argument("--debug", action="store_true")
    args = parser.parse_args()

    if args.restore:
        from chargespot.services.backup_service import restore_file
        restore_file(args.restore, DB_PATH)
        print(f"Database restored from {args.restore}. Previous database saved as {DB_PATH}.before-restore")
        return 0
    if args.reset and os.path.exists(DB_PATH):
        os.remove(DB_PATH)
        print("Old database removed; demo data will be re-created.")

    app = create_app()
    print(f" * ChargeSpot running on http://{args.host}:{args.port}  (Ctrl+C to stop)")
    print("   Driver: driver@chargespot.sa / Driver@123    Admin: admin@chargespot.sa / Admin@123")
    app.run(host=args.host, port=args.port, debug=args.debug, use_reloader=False, threaded=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())

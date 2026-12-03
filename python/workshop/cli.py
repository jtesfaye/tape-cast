"""Command line entrypoint: ``python -m workshop.cli <command> ...``."""
import argparse
import sys

from . import __version__


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="workshop", description="Backtest Workshop CLI")
    p.add_argument("--version", action="version", version=__version__)
    sub = p.add_subparsers(dest="command")
    sub.add_parser("info", help="Print package info")
    # Planned: load-data (Phase 1.2), run-indicator (Phase 2), run-backtest (Phase 3)
    return p


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "info":
        print(f"workshop {__version__}")
        return 0
    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())

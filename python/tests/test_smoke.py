from workshop.cli import main


def test_cli_version(capsys):
    assert main(["version"]) == 0
    assert "workshop" in capsys.readouterr().out

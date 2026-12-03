from workshop.cli import main


def test_cli_info(capsys):
    assert main(["info"]) == 0
    assert "workshop" in capsys.readouterr().out

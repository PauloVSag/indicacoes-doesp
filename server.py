import json
import subprocess
import sys
from pathlib import Path
from flask import Flask, jsonify, send_from_directory
import pandas as pd

BASE_DIR = Path(__file__).resolve().parent
CSV_NAME = "indicacoes.csv"
SCRIPT_NAME = "update_csv.py"  # Replace with your Python script filename

app = Flask(__name__, static_folder=str(BASE_DIR), static_url_path="")


def load_records(csv_path: Path) -> list[dict]:
    df = pd.read_csv(csv_path)
    df_clean = df[["autor", "municipio", "secretaria_provavel", "data_publicacao", "valor"]].copy()
    df_clean["autor"] = df_clean["autor"].fillna("Não informado").astype(str).str.strip()
    df_clean["municipio"] = df_clean["municipio"].fillna("Não informado / Estadual").astype(str).str.strip()
    df_clean["secretaria_provavel"] = df_clean["secretaria_provavel"].fillna("Não informada").astype(str).str.strip()
    df_clean["data_publicacao"] = df_clean["data_publicacao"].fillna("Não informada").astype(str).str.strip()
    df_clean["valor"] = pd.to_numeric(df_clean["valor"], errors="coerce").fillna(0.0)
    return json.loads(df_clean.to_json(orient="records", force_ascii=False))


@app.route("/")
def index():
    return send_from_directory(BASE_DIR, "index.html")


@app.route("/api/records", methods=["GET"])
def get_records():
    csv_path = BASE_DIR / CSV_NAME
    return jsonify({"rows": load_records(csv_path), "fileName": CSV_NAME})


@app.route("/api/update", methods=["POST"])
def run_update():
    script_path = BASE_DIR / SCRIPT_NAME
    if not script_path.exists():
        return jsonify({"ok": False, "error": f"Script '{SCRIPT_NAME}' not found."}), 404

    result = subprocess.run(
        [sys.executable, str(script_path)],
        cwd=str(BASE_DIR),
        capture_output=True,
        text=True,
    )

    if result.returncode != 0:
        return jsonify({
            "ok": False,
            "error": result.stderr.strip() or "Python script failed.",
        }), 500

    csv_path = BASE_DIR / CSV_NAME
    rows = load_records(csv_path)
    return jsonify({
        "ok": True,
        "rows": rows,
        "fileName": CSV_NAME,
        "stdout": result.stdout.strip(),
    })


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)
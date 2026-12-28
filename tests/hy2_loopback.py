"""Run the official HY2 client, server and TCP echo target inside one offline container."""
import datetime as dt
import ipaddress
import json
import secrets
import subprocess
import tempfile
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID

ROOT = Path(__file__).resolve().parents[1]
DEPLOY = ROOT / 'deploy/hy2'


def certificate(folder):
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'localhost')])
    now = dt.datetime.now(dt.timezone.utc)
    san = x509.SubjectAlternativeName([x509.IPAddress(ipaddress.ip_address('127.0.0.1'))])
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - dt.timedelta(minutes=1))
            .not_valid_after(now + dt.timedelta(hours=1))
            .add_extension(san, critical=False).sign(key, hashes.SHA256()))
    pem = serialization.Encoding.PEM
    (folder / 'fullchain.pem').write_bytes(cert.public_bytes(pem))
    (folder / 'privkey.pem').write_bytes(key.private_bytes(
        pem, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))


def run(folder):
    certificate(folder)
    password = secrets.token_urlsafe(32)
    config = (DEPLOY / 'server.example.yaml').read_text()
    (folder / 'server.yaml').write_text(config.replace('password: ""', 'password: ' + json.dumps(password)))
    code = """
        import { profileLinks } from './src/subscriptions/profiles.js';
        const env = { HY2_HOST:'127.0.0.1', HY2_PASSWORD:process.argv[1] };
        console.log(profileLinks(env, 'edge.example.org', crypto.randomUUID())[1]);
    """
    link = subprocess.check_output(['node', '--input-type=module', '-e', code, '--', password],
                                   cwd=ROOT, text=True).strip()
    (folder / 'client.yaml').write_text(f"""server: "{link}"
tls:
  ca: /etc/hysteria/fullchain.pem
tcpForwarding:
  - listen: 127.0.0.1:19001
    remote: 127.0.0.1:19002
""")
    image = subprocess.check_output(['docker', 'compose', 'config', '--images'],
                                    cwd=DEPLOY, text=True).strip()
    script = """
        nc -lk -p 19002 -e /bin/cat &
        hysteria server --disable-update-check -c /etc/hysteria/server.yaml &
        sleep 0.5
        hysteria client --disable-update-check -c /etc/hysteria/client.yaml &
        for i in 1 2 3 4 5; do
          sleep 0.5
          if [ "$( (echo loopback; sleep 0.3) | nc -w 1 127.0.0.1 19001)" = loopback ]; then
            echo 'HY2 profile to TCP echo passed'; exit 0
          fi
        done
        exit 1
    """
    subprocess.run(['docker', 'run', '--rm', '--network', 'none', '--read-only',
                    '-v', f'{folder}:/etc/hysteria:ro', '--entrypoint', '/bin/sh',
                    image, '-ec', script], check=True, timeout=60)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as directory:
        run(Path(directory))

"""Private, encrypted storage for original documents.

Only one backend exists today: `local`, which writes Fernet-encrypted (AES-128-CBC + HMAC-SHA256) files to a
directory on a persistent disk. It is refused on Vercel, whose filesystem is temporary. Production storage
(for example a private S3/R2 bucket) needs a new backend class with the same three methods; until one is
configured, `get_storage()` raises StorageUnavailable and uploads are switched off.

Settings: DOCUMENT_STORAGE_BACKEND ('' or 'local'), DOCUMENT_STORAGE_DIR, DOCUMENT_ENCRYPTION_KEY (a Fernet key).
"""
import os
import tempfile
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings


class StorageUnavailable(Exception):
    pass


class LocalEncryptedStorage:
    name = 'local'

    def __init__(self, root, key):
        self.root = Path(root)
        self.fernet = Fernet(key)

    def _path(self, key):
        path = (self.root / key).resolve()
        if self.root.resolve() not in path.parents:
            raise ValueError('Invalid storage key.')
        return path

    def save(self, key, data: bytes):
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        token = self.fernet.encrypt(data)
        handle, temporary = tempfile.mkstemp(dir=path.parent, prefix='.upload-')
        try:
            with os.fdopen(handle, 'wb') as stream:
                stream.write(token)
            os.replace(temporary, path)
        except BaseException:
            Path(temporary).unlink(missing_ok=True)
            raise

    def read(self, key) -> bytes:
        try:
            return self.fernet.decrypt(self._path(key).read_bytes())
        except (FileNotFoundError, InvalidToken) as error:
            raise StorageUnavailable('The stored document could not be read.') from error

    def delete(self, key):
        self._path(key).unlink(missing_ok=True)


def get_storage():
    backend = getattr(settings, 'DOCUMENT_STORAGE_BACKEND', '')
    if backend != 'local':
        raise StorageUnavailable('Document storage is not configured.')
    if os.getenv('VERCEL'):
        raise StorageUnavailable('Local document storage is not allowed on Vercel; its filesystem is temporary.')
    if retention_days() is None:
        raise StorageUnavailable('Document storage needs DOCUMENT_RETENTION_DAYS set to the approved period (1-3650 days).')
    root, key = settings.DOCUMENT_STORAGE_DIR, settings.DOCUMENT_ENCRYPTION_KEY
    if not root or not key:
        raise StorageUnavailable('Document storage needs DOCUMENT_STORAGE_DIR and DOCUMENT_ENCRYPTION_KEY.')
    try:
        return LocalEncryptedStorage(root, key)
    except ValueError as error:
        raise StorageUnavailable('DOCUMENT_ENCRYPTION_KEY is not a valid Fernet key.') from error


def retention_days():
    """The approved retention period in days, or None when it is missing or outside 1-3650 days."""
    try:
        days = int(str(getattr(settings, 'DOCUMENT_RETENTION_DAYS', '')).strip())
    except ValueError:
        return None
    return days if 1 <= days <= 3650 else None


def storage_available():
    try:
        get_storage()
    except StorageUnavailable:
        return False
    return True

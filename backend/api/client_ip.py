def client_ip(request):
    """The visitor's address. Vercel and Caddy both overwrite X-Forwarded-For, so its first entry can be trusted."""
    forwarded = request.META.get('HTTP_X_FORWARDED_FOR', '')
    return forwarded.split(',')[0].strip() or request.META.get('REMOTE_ADDR', '')

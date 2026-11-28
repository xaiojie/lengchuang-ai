from decimal import Decimal


def handle(request, state):
    if request["path"] != "/api/scale" or request["method"] != "POST":
        return {"status": 404, "body": None}
    try:
        grams, original, target = (Decimal(str(request["body"][key])) for key in ("grams", "original", "target"))
        if not all(number.is_finite() for number in (grams, original, target)):
            raise ValueError()
        if original <= 0:
            return {"status": 422, "body": {"error": "原份数必须大于零"}}
        if grams < 0 or target <= 0:
            raise ValueError()
        scaled = (grams * target / original).quantize(Decimal("0.01"))
        return {"status": 200, "body": {"grams": format(scaled.normalize(), "f")}}
    except (ArithmeticError, KeyError, TypeError, ValueError):
        return {"status": 422, "body": {"error": "请输入有效数量"}}

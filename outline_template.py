"""Default boilerplate for BorntoDev course training outlines.

`default_outline(title, days)` returns the structured JSON document that backs an
Outline. The header/footer boilerplate is verbatim from the reference document
(example-outline.docx) and is pre-filled but editable per outline. The schedule is
seeded with the standard 09:00-16:00 day (morning break, lunch, afternoon break).
"""

from copy import deepcopy


# Standard single-day schedule rows (09.00 - 16.00). Times are pre-filled defaults
# and fully editable in the UI. Break/lunch rows are flagged with isBreak.
def _default_day_rows() -> list[dict]:
    return [
        {"time": "09:00 - 09:45", "topic": "", "bullets": [], "isBreak": False},
        {"time": "09:45 - 10:30", "topic": "", "bullets": [], "isBreak": False},
        {"time": "10:30 - 10:45", "topic": "พักเบรคช่วงเช้า", "bullets": [], "isBreak": True},
        {"time": "10:45 - 12:00", "topic": "", "bullets": [], "isBreak": False},
        {"time": "12:00 - 13:00", "topic": "พักรับประทานอาหารกลางวัน", "bullets": [], "isBreak": True},
        {"time": "13:00 - 14:00", "topic": "", "bullets": [], "isBreak": False},
        {"time": "14:00 - 14:45", "topic": "", "bullets": [], "isBreak": False},
        {"time": "14:45 - 15:00", "topic": "พักเบรคช่วงบ่าย", "bullets": [], "isBreak": True},
        {"time": "15:00 - 15:50", "topic": "", "bullets": [], "isBreak": False},
        {"time": "15:50 - 16:00", "topic": "การสรุปและถามตอบ", "bullets": [], "isBreak": False},
    ]


def _default_sections() -> list[dict]:
    return [
        {"id": "details", "heading": "รายละเอียดหลักสูตร", "type": "paragraphs", "body": []},
        {"id": "outcomes", "heading": "ผลลัพธ์ที่คาดหวัง", "type": "bullets", "items": []},
        {"id": "audience", "heading": "ใครบ้างที่ควรเข้าอบรมในหลักสูตรนี้", "type": "bullets", "items": []},
        {"id": "prereq", "heading": "ความรู้พื้นฐานก่อนเข้าเรียน", "type": "bullets", "items": []},
        {"id": "equipment", "heading": "อุปกรณ์ที่จำเป็นสำหรับเข้าเรียน", "type": "bullets", "items": []},
        {"id": "assessment", "heading": "การวัดผล และ การประเมินคุณภาพของการเรียน", "type": "bullets", "items": []},
    ]


def _default_footer() -> dict:
    return {
        "paymentConditions": [
            "1. ให้ทำการโอน / ชำระเงินเต็มจำนวนภายใน 14 วันหลังจากได้รับใบแจ้งหนี้ "
            "เมื่อดำเนินการเรียบร้อยแล้วส่งหลักฐานการชำระเงินที่ biz@borntodev.com",
            "2. กรณีจ่ายเป็นเช็คสั่งจ่าย (Cheque) ในนาม บริษัท บอร์นทูเดฟ จำกัด หรือ BorntoDev Co., Ltd. "
            "ให้ชำระเต็มจำนวน โดยสามารถนัดรับเช็คพร้อมกับเอกสารหัก ณ ที่จ่าย (ถ้ามี) ได้ที่ "
            "biz@borntodev.com หรือ โทรติดต่อ 02-096-2899",
            "3. รายละเอียดสำหรับการออกเอกสารหัก ณ ที่จ่าย สามารถระบุข้อมูลด้านล่างนี้",
        ],
        "company": (
            "บริษัท บอร์นทูเดฟ จำกัด (สำนักงานใหญ่) เลขที่ผู้เสียภาษี 0105560211744 "
            "ที่อยู่ 144/25 ถนนเสรีไทย แขวงคลองจั่น เขตบางกะปิ กรุงเทพ 10240 เบอร์ติดต่อ 02-096-2899"
        ),
        "bank": {
            "name": "ธนาคารไทยพาณิชย์",
            "account": "160-406107-2",
            "accountName": "บริษัท บอร์นทูเดฟ จำกัด",
            "type": "บัญชีออมทรัพย์",
            "branch": "เดอะมอลล์บางกะปิ",
        },
    }


def default_day_rows() -> list[dict]:
    """Public copy of the standard day's rows (used when adding a day in the UI)."""
    return deepcopy(_default_day_rows())


def default_outline(title: str, days: int = 1) -> dict:
    """Build a fresh outline document for the given title and number of days."""
    day_count = max(1, int(days or 1))
    schedule_days = []
    for i in range(day_count):
        label = f"วันที่ {i + 1} (09.00 - 16.00 น.)" if day_count > 1 else "หลักสูตร 1 วัน (09.00 - 16.00 น.)"
        schedule_days.append({"label": label, "rows": deepcopy(_default_day_rows())})

    return {
        "header": {
            "courseTitle": title,
            "instructor": "ทีมอาจารย์จาก BorntoDev",
        },
        "sections": _default_sections(),
        "schedule": {"days": schedule_days},
        "footer": _default_footer(),
    }

"""每日学习日志 API

状态标签：
  studied — 学了
  rest    — 休息日
  slacked — 摆烂了
  busy    — 忙其他事
"""

from fastapi import APIRouter, Depends

from backend.db import get_db

router = APIRouter(tags=["logs"])


@router.get("/logs/today")
def get_today(db=Depends(get_db)):
    """获取今日日志（无则返回空模板）。"""
    from datetime import datetime
    today = datetime.now().strftime("%Y-%m-%d")
    log = db.get_log_by_date(today)
    return log or {"date": today, "content": "", "study_duration_min": 0, "status": ""}


@router.post("/logs")
def upsert_log(body: dict, db=Depends(get_db)):
    """写入/更新日志。"""
    log_date = body.get("date", "")
    if not log_date:
        return {"error": "date is required"}
    log_id = db.upsert_daily_log(
        log_date=log_date,
        content=body.get("content", ""),
        study_duration_min=body.get("duration_min", 0),
        status=body.get("status", "studied"),
    )
    return {"ok": True, "id": log_id}


@router.put("/logs/{log_date}")
def update_log(log_date: str, body: dict, db=Depends(get_db)):
    """更新指定日期的日志。"""
    db.upsert_daily_log(
        log_date=log_date,
        content=body.get("content", ""),
        study_duration_min=body.get("duration_min", 0),
        status=body.get("status", "studied"),
    )
    return {"ok": True}


@router.get("/logs/heatmap")
def heatmap(year: int = 0, db=Depends(get_db)):
    """获取热力图数据。"""
    from datetime import datetime
    if not year:
        year = datetime.now().year
    return db.get_heatmap_data(year)


@router.get("/logs")
def list_logs(year: int = 0, db=Depends(get_db)):
    """获取某年所有日志。"""
    from datetime import datetime
    if not year:
        year = datetime.now().year
    return db.get_logs_by_year(year)

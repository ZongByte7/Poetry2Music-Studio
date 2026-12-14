"""Run the pinned ACE-Step API with per-task cooperative cancellation."""
from threading import get_ident

from fastapi import Depends, HTTPException


def install_cancellation(server):
    run_job = server.run_one_job_runtime
    run_blocking = server.run_blocking_generate

    async def queued_job(**kwargs):
        record = kwargs["store"].get(kwargs["job_id"])
        if getattr(record, "studio_cancelled", False):
            kwargs["store"].mark_failed(kwargs["job_id"], "制作已取消")
            return
        await run_job(**kwargs)

    def blocking_job(**kwargs):
        record = kwargs["store"].get(kwargs["job_id"])
        owner = get_ident()

        def checkpoint(*_args):
            if get_ident() == owner and getattr(record, "studio_cancelled", False):
                raise RuntimeError("制作已取消")

        checkpoint()
        # The decoder runs once per diffusion step on the generation thread.
        decoder = kwargs["selected_handler"].model.decoder
        hook = decoder.register_forward_pre_hook(checkpoint)
        generate_music = kwargs["generate_music_fn"]

        def generate(**params):
            progress = params["progress"]

            def report(*args, **values):
                checkpoint()
                return progress(*args, **values)

            checkpoint()
            return generate_music(**{**params, "progress": report})

        try:
            result = run_blocking(**{**kwargs, "generate_music_fn": generate})
            checkpoint()
            return result
        finally:
            hook.remove()

    server.run_one_job_runtime = queued_job
    server.run_blocking_generate = blocking_job

    @server.app.post("/studio/cancel/{job_id}", dependencies=[Depends(server.verify_api_key)])
    async def cancel(job_id: str):
        record = server.app.state.job_store.get(job_id)
        if not record:
            raise HTTPException(404, "找不到模型任务")
        if record.status in ("queued", "running"):
            record.studio_cancelled = True
        return {"code": 200, "data": {"task_id": job_id, "status": record.status}}


if __name__ == "__main__":
    import uvicorn
    from acestep import api_server

    install_cancellation(api_server)
    uvicorn.run(api_server.app, host="127.0.0.1", port=8001, workers=1)

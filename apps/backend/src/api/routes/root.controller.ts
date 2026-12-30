import {
  Controller,
  Get,
  Inject,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ReadinessService } from '@gitroom/backend/services/readiness.service';

@Controller('/')
export class RootController {
  constructor(
    @Inject(ReadinessService)
    private readonly readinessService: ReadinessService
  ) {}

  @Get('/')
  getRoot(): string {
    return 'App is running!';
  }

  @Get('/health-check')
  async readiness() {
    if (!(await this.readinessService.isReady())) {
      throw new ServiceUnavailableException();
    }
    return { status: 'ok' };
  }
}

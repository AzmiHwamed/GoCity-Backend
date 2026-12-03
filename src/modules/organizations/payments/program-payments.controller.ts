import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { TokenPurchasesService } from '../../traveler-core/token-purchases.service';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseTitle } from '../../../common/response/api-response';
import { CurrentUser, Public, Roles } from '../../auth/decorators';
import { UserRole } from '../../users/entities/user.entity';
import { StartProgramPaymentDto } from './program-payment.dto';
import { ProgramPaymentsService } from './program-payments.service';
import { SkipRateLimit } from '../../../common/rate-limit/rate-limit.decorator';

@ApiTags('Program payments')
@ApiBearerAuth()
@Controller('programs/:id/payments')
export class ProgramPaymentsController {
  constructor(private readonly payments: ProgramPaymentsService) {}

  @Post()
  @ApiOperation({
    summary: 'Start paying a program fee with Moyasar',
    description:
      'Creates a Moyasar invoice and returns its hosted checkout `checkoutUrl`. Open it; Moyasar returns the payer to MOYASAR_RETURN_URL (or <APP_BASE_URL>/payment-result for returnTo=web) with ?payment=<id>&program=<id>.',
  })
  @ResponseTitle('Payment started')
  start(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser('id') userId: number,
    @Body() dto: StartProgramPaymentDto,
  ) {
    return this.payments.start(id, userId, dto.payment, dto.returnTo, dto.accommodationIds);
  }

  @Get()
  @ApiOperation({ summary: 'My latest payment attempts for this program' })
  history(@Param('id', ParseIntPipe) id: number, @CurrentUser('id') userId: number) {
    return this.payments.history(id, userId);
  }

  @Post(':paymentId/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Check a payment with Moyasar after the payer returns',
    description: 'A paid invoice makes you a participant. Safe to call more than once.',
  })
  verify(@Param('paymentId', ParseIntPipe) paymentId: number, @CurrentUser('id') userId: number) {
    return this.payments.verify(paymentId, userId);
  }
}

/** Organizer view of who booked a program, what they chose and what they paid. */
@ApiTags('Program payments')
@ApiBearerAuth()
@Controller('organizations/programs/:id/bookings')
export class OrganizerProgramBookingsController {
  constructor(private readonly payments: ProgramPaymentsService) {}

  @Get()
  @Roles(UserRole.ORGANIZATION)
  @ApiOperation({
    summary: 'Bookings of one of my programs, with accommodation and payment status',
    description:
      'Read-only. Lists everyone who joined or left, plus checkouts started in the last 48 hours that are not paid yet. Participants who left after paying are flagged with needsRefund; refunds are made in the Moyasar dashboard.',
  })
  list(@Param('id', ParseIntPipe) id: number, @CurrentUser('id') organizationId: number) {
    return this.payments.programBookings(id, organizationId);
  }
}

/** Moyasar posts paid invoices here: point MOYASAR_CALLBACK_URL at it. Server-to-server: not rate limited. */
@Public()
@SkipRateLimit()
@Controller('payments/moyasar')
export class MoyasarCallbackController {
  private readonly logger = new Logger(MoyasarCallbackController.name);
  constructor(
    private readonly payments: ProgramPaymentsService,
    private readonly tokenPurchases: TokenPurchasesService,
  ) {}

  @Post('callback')
  @HttpCode(HttpStatus.OK)
  @ApiExcludeEndpoint()
  async callback(@Body() body: Record<string, unknown>) {
    if (!(await this.payments.handleCallback(body))) {
      const handled = await this.tokenPurchases.handleCallback(String(body.id));
      if (!handled) this.logger.warn(`Callback for an invoice GoCity did not create: ${String(body.id)}`);
    }
    return { received: true };
  }
}
